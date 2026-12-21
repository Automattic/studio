import { buildAttachedFilesPromptBlock } from '../../protocol/chat-files';
import { chatAuthor, hasTurnInput, replyMentions, STUDIO_AGENT } from '../../protocol/chat-agents';
import { getAgentEndFailure } from '../../protocol/errors';
import { formatReplyPrompt } from '../../protocol/reply-reference';
import { getAgentEndTurnResult } from '../../protocol/session-events';
import { resolveSessionThinking } from '../../protocol/sessions/model';
import type { ChatAgentRuntime, ChatTurnContext, ChatTurnResult } from '../../protocol/chat-agents';
import type { StudioChatImage } from '../../protocol/chat-images';
import type { JsonEvent } from '../../protocol/json-events';
import type { StudioAgentHost } from '../host';
import type { LiveGalleryEdit } from '../live-gallery-edit';
import type { SiteInfo } from '../types';
import type { AiConnection, AiModelId } from '@studio/providers';

type MessageEvent = Extract< JsonEvent, { type: 'message' } >[ 'message' ];
type StudioTurnOptions = {
	sessionId: string;
	entries: ChatTurnContext[ 'entries' ];
	append: ChatTurnContext[ 'append' ];
	prompt: string;
	images?: StudioChatImage[];
	person: ChatTurnContext[ 'author' ];
	mentions: ChatTurnContext[ 'mentions' ];
	attribution: { author: ChatTurnContext[ 'author' ]; inReplyTo: string };
	inputAlreadyRecorded: boolean;
	ai: AiConnection;
	thinking: ReturnType< typeof resolveSessionThinking >;
	chatHost: ChatTurnContext[ 'host' ];
	activeSite?: SiteInfo | null;
	liveGalleryEdit?: LiveGalleryEdit;
	onAskUser: ChatTurnContext[ 'host' ][ 'askUser' ];
	onShowQuestions: ChatTurnContext[ 'host' ][ 'showQuestions' ];
	unattended?: boolean;
	onConnecting( connecting: boolean ): void;
	onEvent( event: MessageEvent ): void;
};

export function createStudioChatRuntime( services: {
	host( context: ChatTurnContext ): StudioAgentHost;
	model( context: ChatTurnContext ): Promise< AiModelId >;
	connect(
		model: AiModelId,
		context: ChatTurnContext,
		thinking: StudioTurnOptions[ 'thinking' ]
	): Promise< AiConnection >;
	runPi(
		host: StudioAgentHost,
		options: StudioTurnOptions
	):
		| {
				result: Promise< void | { failure?: string } >;
				interrupt(): void | Promise< void >;
				steer( text: string, images?: StudioChatImage[] ): boolean | Promise< boolean >;
				hasTool?( name: string ): boolean;
		  }
		| Promise< {
				result: Promise< void | { failure?: string } >;
				interrupt(): void | Promise< void >;
				steer( text: string, images?: StudioChatImage[] ): boolean | Promise< boolean >;
				hasTool?( name: string ): boolean;
		  } >;
	prepareLocalGalleryEdit?(
		host: StudioAgentHost,
		images: StudioChatImage[],
		reply: ChatTurnContext[ 'reply' ],
		sessionId: string,
		turnId: string,
		hasAnnotations?: boolean
	): Promise<
		| {
				context: string;
				finish( success: boolean, sitePath?: string ): Promise< string | undefined >;
		  }
		| undefined
	>;
} ): ChatAgentRuntime {
	return {
		listAgents: () => [ STUDIO_AGENT ],
		async runTurn( member, context ): Promise< ChatTurnResult > {
			const { sessionId, entries, images, reply, signal, inReplyTo, append, emit } = context;
			const model = await services.model( context );
			const thinking = resolveSessionThinking( entries, model );
			const [ ai, activeSite ] = await Promise.all( [
				services.connect( model, context, thinking ),
				context.host.getActiveSite(),
			] );
			if ( signal.aborted ) return { status: 'interrupted' };
			const host = services.host( context );
			const inputAlreadyRecorded = hasTurnInput( entries, inReplyTo );
			const photo =
				! activeSite?.remoteSite && ! inputAlreadyRecorded
					? await services.prepareLocalGalleryEdit?.(
							host,
							images ?? [],
							reply,
							sessionId,
							inReplyTo,
							context.hasAnnotations
					  )
					: undefined;
			let galleryImportFailed = false;
			let status: ChatTurnResult[ 'status' ] = 'success';
			let errorMessage: string | undefined;
			let mentions: ChatTurnResult[ 'mentions' ];
			let turn: Awaited< ReturnType< typeof services.runPi > > | undefined;
			const onAbort = () => {
				void turn?.interrupt();
			};
			try {
				if ( signal.aborted ) return { status: 'interrupted' };
				turn = await services.runPi( host, {
					sessionId,
					entries,
					append,
					activeSite,
					ai,
					thinking,
					images,
					chatHost: context.host,
					prompt:
						formatReplyPrompt( context.prompt, reply ) +
						( context.files?.length ? buildAttachedFilesPromptBlock( context.files ) : '' ) +
						( photo ? '\n\n' + photo.context : '' ),
					person: context.author,
					mentions: context.mentions,
					attribution: { author: chatAuthor( member ), inReplyTo },
					inputAlreadyRecorded,
					liveGalleryEdit:
						activeSite?.remoteSite && ! inputAlreadyRecorded && reply?.sessionId === sessionId
							? {
									entryId: reply.entryId,
									turnId: inReplyTo,
									onImportFailed: () => {
										galleryImportFailed = true;
									},
							  }
							: undefined,
					onAskUser: context.host.askUser,
					onShowQuestions: context.host.showQuestions,
					unattended: context.host.unattended,
					onConnecting: ( connecting ) =>
						emit( { type: 'site.connecting', timestamp: new Date().toISOString(), connecting } ),
					onEvent: ( message ) => {
						if ( message.type === 'message_end' && message.message.role === 'assistant' )
							mentions = replyMentions( message.message );
						if ( message.type === 'agent_end' && ! message.willRetry ) {
							const result = getAgentEndTurnResult( message );
							status = result.interrupted ? 'interrupted' : result.success ? 'success' : 'error';
							errorMessage = getAgentEndFailure( message )?.message || undefined;
						}
						emit( { type: 'message', timestamp: new Date().toISOString(), message } );
					},
				} );
				context.setSteer?.( turn.steer );
				signal.addEventListener( 'abort', onAbort, { once: true } );
				if ( signal.aborted ) onAbort();
				const result = await turn.result;
				if ( result?.failure !== undefined ) {
					status = 'error';
					errorMessage = result.failure || undefined;
				}
			} catch ( error ) {
				status = 'error';
				throw error;
			} finally {
				signal.removeEventListener( 'abort', onAbort );
				if ( signal.aborted ) status = 'interrupted';
				try {
					if (
						( await photo?.finish( status === 'success', activeSite?.path ) ) === 'import-failed'
					)
						galleryImportFailed = true;
				} catch {
					status = 'error';
					errorMessage = 'Couldn’t save the edited image. The original is unchanged.';
				}
			}
			return { status, mentions, errorMessage, galleryImportFailed, hasTool: turn?.hasTool };
		},
	};
}
