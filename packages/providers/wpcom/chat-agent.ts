import { parseRemoteSite } from '../index';
import { createSiteAgentConnection } from './sites/agent';
import type { AiConnection, SiteAgent } from '../types';
import type {
	TranscriptContext,
	AssistantMessage,
	AssistantMessageEvent,
	Message,
} from '@earendil-works/pi-ai';

interface Author {
	id: string;
	kind: 'person' | 'agent';
	name?: string;
	avatar?: string;
}

type Mention = { type: Author[ 'kind' ]; id: string };
type AttributedMessage = Message & { author?: Author; inReplyTo?: string; mentions?: Mention[] };
type Member = Author & { runtime: string; config?: Record< string, unknown > };
type ListedAgent = Pick< SiteAgent, 'id' | 'name' | 'icon' | 'defaultModel' >;
type Discovery = { siteId?: string; agents?: readonly ListedAgent[] };
type SiteTurnEvent =
	| { type: 'agent_start' }
	| { type: 'turn_start' }
	| { type: 'message_start'; message: AttributedMessage }
	| { type: 'message_end'; message: AttributedMessage }
	| {
			type: 'message_update';
			message: AssistantMessage & { author: Author; inReplyTo: string };
			assistantMessageEvent: AssistantMessageEvent;
	  }
	| { type: 'turn_end'; message: AssistantMessage; toolResults: [] }
	| { type: 'agent_end'; messages: AssistantMessage[]; willRetry: false };

function definition( siteId: string, agent: ListedAgent ) {
	return {
		id: `agent:site:${ siteId }:${ agent.id }` as const,
		kind: 'agent' as const,
		name: agent.name,
		avatar: agent.icon,
		runtime: 'site',
		config: { siteId, agentId: agent.id, model: agent.defaultModel },
		policy: { respond: 'always' as const },
	};
}

// Hosts that hold provider configs (the CLI) pass a transport that also reaches sites over SSH;
// without one, WordPress.com sites connect with the signed-in token.
export function createSiteChatRuntime(
	openSiteAgent?: (
		siteId: string,
		options: { agentId: string; sessionId: string; model?: string }
	) => Promise< AiConnection >
) {
	return {
		listAgents: ( { siteId, agents }: Discovery ) =>
			siteId ? ( agents ?? [] ).map( ( agent ) => definition( siteId, agent ) ) : [],
		resolveAgent: ( id: string, { siteId }: Discovery ) =>
			siteId &&
			parseRemoteSite( siteId ).provider === 'wpcom' &&
			id === `agent:site:${ siteId }:site-agent`
				? definition( siteId, { id: 'site-agent', name: 'Site agent' } )
				: undefined,
		isAvailable: ( member: Member, { siteId }: Discovery ) =>
			!! siteId && member.config?.siteId === siteId && typeof member.config.agentId === 'string',
		async runTurn(
			member: Member,
			context: {
				sessionId: string;
				entries: readonly { type: string; message?: { role: string } }[];
				prompt: string;
				images?: readonly { dataBase64: string; mimeType: string }[];
				mentions?: Mention[];
				author: Author;
				inReplyTo: string;
				reply?: { excerpt?: string };
				signal: AbortSignal;
				append( entry: { type: 'message'; message: AttributedMessage } ): Promise< string >;
				emit( event: { type: 'message'; timestamp: string; message: SiteTurnEvent } ): void;
				host: { getToken(): Promise< string | undefined > };
			}
		) {
			const { sessionId, entries, prompt, images, inReplyTo, signal } = context;
			const { siteId, agentId, model } = member.config ?? {};
			if ( typeof siteId !== 'string' || typeof agentId !== 'string' )
				throw new Error( `Site agent unavailable: ${ member.id }` );
			const options = { agentId, sessionId, model: typeof model === 'string' ? model : undefined };
			const { provider, identifier } = parseRemoteSite( siteId );
			let ai: AiConnection;
			if ( openSiteAgent ) {
				ai = await openSiteAgent( siteId, options );
			} else if ( provider === 'wpcom' && identifier ) {
				const token = await context.host.getToken();
				if ( ! token ) throw new Error( 'Log in to WordPress.com to use its site agent.' );
				ai = createSiteAgentConnection( { token, blogId: Number( identifier ) }, options );
			} else {
				throw new Error( `Site agent unavailable: ${ member.id }` );
			}
			if ( signal.aborted ) return { status: 'interrupted' as const };
			if ( ! ai.stream ) throw new Error( 'The site agent does not stream replies.' );
			const history = entries.flatMap( ( entry ) => {
				if (
					entry.type !== 'message' ||
					( entry.message?.role !== 'user' && entry.message?.role !== 'assistant' )
				)
					return [];
				const message = entry.message as AttributedMessage;
				return [ message ];
			} );
			const transcript = history.flatMap( ( message ) => {
				if (
					! message.author ||
					message.author.id === member.id ||
					message.role === 'toolResult' ||
					message.role === 'system' ||
					( message.inReplyTo === inReplyTo && message.role === 'user' )
				)
					return [];
				const text =
					typeof message.content === 'string'
						? message.content
						: message.content
								.flatMap( ( part ) => ( part.type === 'text' ? [ part.text ] : [] ) )
								.join( '\n' );
				return text ? [ `[${ message.author.name ?? message.author.id }]: ${ text }` ] : [];
			} );
			const text = context.reply?.excerpt
				? `Replying to:\n${ context.reply.excerpt }\n\n${ prompt }`
				: prompt;
			const input = {
				role: 'user' as const,
				content: [
					{ type: 'text' as const, text },
					...( images ?? [] ).map( ( image ) => ( {
						type: 'image' as const,
						data: image.dataBase64,
						mimeType: image.mimeType,
					} ) ),
				],
				timestamp: Date.now(),
				author: context.author,
				mentions: context.mentions,
				inReplyTo,
			};
			const emit = ( message: SiteTurnEvent ) =>
				context.emit( { type: 'message', timestamp: new Date().toISOString(), message } );
			emit( { type: 'agent_start' } );
			emit( { type: 'turn_start' } );
			if ( ! history.some( ( message ) => message.inReplyTo === inReplyTo ) ) {
				emit( { type: 'message_start', message: input } );
				await context.append( { type: 'message', message: input } );
				emit( { type: 'message_end', message: input } );
			}
			const author = {
				id: member.id,
				name: member.name,
				kind: member.kind,
				...( member.avatar ? { avatar: member.avatar } : {} ),
			};
			const stream = ai.stream(
				ai.model,
				{
					messages: [
						transcript.length
							? {
									...input,
									content: [
										{
											type: 'text',
											text: `Chat transcript:\n${ transcript.join( '\n' ) }\n\nCurrent message:`,
										},
										...input.content,
									],
							  }
							: input,
					],
				} as unknown as TranscriptContext,
				{ signal }
			);
			for await ( const event of stream ) {
				if ( event.type === 'start' ) {
					emit( {
						type: 'message_start',
						message: { ...event.partial, content: [], author, inReplyTo },
					} );
				} else if ( 'partial' in event ) {
					const partial = {
						...event.partial,
						content: [ ...event.partial.content ],
						author,
						inReplyTo,
					};
					emit( {
						type: 'message_update',
						message: partial,
						assistantMessageEvent: { ...event, partial },
					} );
				}
			}
			const output = await stream.result();
			const mentions = output.content.flatMap( ( part ) =>
				part.type === 'text'
					? Array.from(
							part.text.matchAll( /(?:^|\s)@(agent:[\w:@/+-]+)(?=$|[\s.,!?])/g ),
							( [ , id ] ) => ( { type: 'agent' as const, id } )
					  )
					: []
			);
			const message = { ...output, author, inReplyTo, ...( mentions.length ? { mentions } : {} ) };
			await context.append( { type: 'message', message } );
			emit( { type: 'message_end', message } );
			emit( { type: 'turn_end', message, toolResults: [] } );
			emit( { type: 'agent_end', messages: [ message ], willRetry: false } );
			return {
				status:
					signal.aborted || output.stopReason === 'aborted'
						? ( 'interrupted' as const )
						: output.stopReason === 'error'
						? ( 'error' as const )
						: ( 'success' as const ),
				mentions,
				errorMessage: output.errorMessage,
			};
		},
	};
}
