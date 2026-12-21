import { createLiveChatHost } from './chat-agents';
import { runChatResponders } from '@studio/agent/core/chat-agents';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { collectQuestionAnswers } from '@studio/agent/protocol/agent-events';
import { formatReplyPrompt } from '@studio/agent/protocol/reply-reference';
import { resolveActiveSiteFromEntries } from '@studio/agent/protocol/sessions/active-site';
import {
	chatAuthor,
	chatPerson,
	isChatMember,
	getChatMembers,
	siteAgentSelection,
	siteChatAgent,
	withChatPerson,
	CHAT_PERSON,
	STUDIO_AGENT,
	type ChatMember,
	type ChatAuthor,
} from '@studio/agent/protocol/chat-agents';
import { isUnlaunchedPreview } from '../sites';
import { createLiveAgentHost } from './host';
import type { LiveChats } from '../chats';
import type { LiveSignIn } from '../auth';
import type { WpCliAsset } from '../ssh';
import type { AskUserQuestion, SiteInfo, StudioAgentHost } from '@studio/agent/browser';
import type {
	ActiveAgentRun,
	AgentEvent,
	AgentRunEvent,
} from '@studio/agent/protocol/agent-events';
import type { StudioAiSessionInputPayload } from '@studio/agent/protocol/chat-images';
import type { StudioUserPromptData } from '@studio/agent/protocol/sessions/entry-types';
import type { RemoteSessionSite, TurnStatus } from '@studio/agent/protocol/sessions/types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { AiModelId, ProviderId } from '@studio/providers';

interface Run {
	runId: string;
	sessionId: string;
	startedAt: number;
	interrupt?: () => void;
	steer?: ( text: string, images?: StudioAiSessionInputPayload[ 'images' ] ) => boolean;
	interrupted: boolean;
	pendingQuestions: AskUserQuestion[];
	pendingAnswers?: Record< string, string >;
	questionRequestId?: string;
	resolveAnswers?: ( answers: Record< string, string > ) => void;
	// Messages sent while the turn runs, in the order the agent will read them.
	steering: { id: string; payload: StudioAiSessionInputPayload; text: string }[];
}

function nowIso() {
	return new Date().toISOString();
}

/**
 * Studio Code in a browser. The agent (`createBrowserAgent`) runs each turn on the chat's site;
 * this keeps what the CLI keeps around it elsewhere: the runs and their events for the chat, and
 * the entries that mark a turn in the conversation.
 */
export class LiveAgentRuns {
	private readonly runs = new Map< string, Run >();
	private readonly host: StudioAgentHost;
	private signIn: LiveSignIn | null = null;

	constructor(
		private readonly chats: LiveChats,
		private readonly wpCli: WpCliAsset,
		private readonly emitEvent: ( event: AgentRunEvent ) => void
	) {
		this.host = createLiveAgentHost( async () => this.signIn ?? undefined );
	}

	setSignIn( signIn: LiveSignIn | null ) {
		this.signIn = signIn;
	}

	async createSession( site?: RemoteSessionSite ) {
		const members = withChatPerson(
			site?.members ?? [
				CHAT_PERSON,
				site?.siteAgent ? siteChatAgent( { siteId: site.id, ...site.siteAgent } ) : STUDIO_AGENT,
			],
			chatPerson( this.signIn?.user )
		);
		const summary = await this.chats.create(
			site && { id: site.id, name: site.name, url: site.url }
		);
		if ( site ) {
			await this.chats.appendCustom( summary.id, 'studio.site_selected', {
				siteName: site.name,
				sitePath: '',
				remoteSite: site.id,
				url: site.url,
			} );
		}
		await this.chats.appendCustom( summary.id, 'studio.chat_members', { members } );
		return summary;
	}

	async addChatMember( sessionId: string, member: ChatMember ) {
		if ( ! isChatMember( member ) ) throw new Error( 'Invalid chat member.' );
		const chat = await this.chats.read( sessionId );
		if ( ! chat ) throw new Error( `Session ${ sessionId } not found` );
		const members = getChatMembers(
			chat.entries,
			resolveActiveSiteFromEntries( chat.entries )?.remoteSite ?? chat.site?.id
		);
		if ( ! members.some( ( existing ) => existing.id === member.id ) )
			await this.chats.appendCustom( sessionId, 'studio.chat_members', {
				members: [ ...members, member ],
			} );
	}

	async getActiveRuns(): Promise< ActiveAgentRun[] > {
		return [ ...this.runs.values() ].map( ( run ) => ( {
			runId: run.runId,
			sessionId: run.sessionId,
			startedAt: run.startedAt,
			phase: run.interrupted ? 'interrupting' : 'running',
			...( run.pendingQuestions.length
				? {
						pendingQuestions: run.pendingQuestions,
						pendingAnswers: run.pendingAnswers,
						questionRequestId: run.questionRequestId,
				  }
				: {} ),
		} ) );
	}

	async setSessionModel( sessionId: string, model: AiModelId ) {
		await this.chats.append( sessionId, {
			type: 'model_change',
			provider: '',
			modelId: model,
		} );
	}

	// Switch the model of the chat's site agent from its next turn. The agent itself stays.
	async setSessionSiteAgentModel( sessionId: string, model: string ) {
		const chat = await this.chats.read( sessionId );
		const remoteSite =
			chat && ( resolveActiveSiteFromEntries( chat.entries )?.remoteSite ?? chat.site?.id );
		if ( ! chat || ! remoteSite ) throw new Error( `Session ${ sessionId } has no site agent` );
		await this.chats.appendCustom( sessionId, 'studio.chat_members', {
			members: getChatMembers( chat.entries, remoteSite ).map( ( member ) =>
				member.kind === 'agent' && siteAgentSelection( member, remoteSite )
					? { ...member, config: { ...member.config, model } }
					: member
			),
		} );
	}

	async setSessionProvider(
		sessionId: string,
		provider: ProviderId,
		model: AiModelId,
		thinking?: ThinkingSetting
	) {
		await this.chats.appendCustom( sessionId, 'studio.session_context', {
			provider,
			model,
			...( thinking ? { thinking } : {} ),
		} );
	}

	async setSessionThinking( sessionId: string, model: AiModelId, thinking: ThinkingSetting ) {
		await this.chats.appendCustom( sessionId, 'studio.session_context', { model, thinking } );
	}

	async interrupt( runId: string ) {
		const run = this.runs.get( runId );
		if ( ! run ) {
			return;
		}
		run.interrupted = true;
		this.emit( run, { type: 'run.interrupting', timestamp: nowIso() } );
		run.resolveAnswers?.( {} );
		run.interrupt?.();
	}

	async answer( runId: string, answers: Record< string, string >, questionRequestId?: string ) {
		const run = this.runs.get( runId );
		if (
			! run?.resolveAnswers ||
			run.interrupted ||
			( questionRequestId && run.questionRequestId !== questionRequestId )
		) {
			throw new Error( 'This question is no longer pending.' );
		}
		const complete = collectQuestionAnswers( run, answers );
		if ( complete ) run.resolveAnswers( complete );
	}

	// Hands the running turn a message to read at its next step. False when the turn can't take it.
	async steer( runId: string, id: string, payload: StudioAiSessionInputPayload ) {
		const run = this.runs.get( runId );
		const text = formatReplyPrompt( payload.prompt, payload.reply );
		if ( payload.mentions?.length || ! run?.steer?.( text, payload.images ) ) {
			return false;
		}
		run.steering.push( { id, payload, text } );
		return true;
	}

	async continueSession(
		sessionId: string,
		prompt: string,
		options: Omit< StudioAiSessionInputPayload, 'prompt' > = {}
	): Promise< { runId: string } > {
		if ( [ ...this.runs.values() ].some( ( run ) => run.sessionId === sessionId ) ) {
			throw new Error( 'This conversation is already running.' );
		}
		const run: Run = {
			runId: crypto.randomUUID(),
			sessionId,
			startedAt: Date.now(),
			interrupted: false,
			pendingQuestions: [],
			steering: [],
		};
		this.runs.set( run.runId, run );
		const { chats } = this;
		let leased = false;
		try {
			const signIn = this.signIn;
			if ( ! signIn ) {
				throw new Error( 'Log in to WordPress.com to use Studio Code.' );
			}
			await chats.takeLease( sessionId );
			leased = true;
			const chat = await chats.read( sessionId );
			if ( ! chat ) {
				throw new Error( `Session ${ sessionId } not found` );
			}
			const remoteSite = resolveActiveSiteFromEntries( chat.entries )?.remoteSite ?? chat.site?.id;
			const members = getChatMembers( chat.entries, remoteSite );
			const person = chatPerson( signIn.user );
			const roster = withChatPerson( members, person );
			if ( roster !== members )
				await chats.appendCustom( sessionId, 'studio.chat_members', { members: roster } );
			const turnId = options.turnId ?? crypto.randomUUID();
			await chats.appendCustom( sessionId, 'studio.user_prompt', {
				author: chatAuthor( person ),
				mentions: options.mentions,
				text: options.displayMessage ?? prompt,
				source: 'prompt',
				inputId: turnId,
				reply: options.reply,
				attachments: buildChatAttachmentSummaries( options.images ?? [], [] ),
				visualAnnotations: options.visualAnnotations,
			} );

			// A rejected send restores the composer. Acknowledge only after the prompt is saved,
			// then let the caller subscribe before the first event.
			setTimeout(
				() =>
					void this.execute(
						run,
						prompt,
						{ ...options, turnId },
						signIn,
						chat,
						chatAuthor( person ),
						roster
					),
				0
			);
			return { runId: run.runId };
		} catch ( error ) {
			this.runs.delete( run.runId );
			if ( leased ) await chats.releaseLease( sessionId );
			throw error;
		}
	}

	private emit( run: Run, event: AgentEvent ) {
		this.emitEvent( { runId: run.runId, sessionId: run.sessionId, event } );
	}

	private async execute(
		run: Run,
		prompt: string,
		options: Omit< StudioAiSessionInputPayload, 'prompt' > & { turnId: string },
		signIn: LiveSignIn,
		chat: NonNullable< Awaited< ReturnType< LiveChats[ 'read' ] > > >,
		person: ChatAuthor,
		members: ChatMember[]
	) {
		const { sessionId } = run;
		const { chats } = this;
		this.emit( run, { type: 'run.started', timestamp: nowIso() } );
		this.emit( run, { type: 'turn.started', timestamp: nowIso() } );
		let status: TurnStatus = 'success';
		let errorMessage: string | undefined;
		let galleryImportFailed = false;
		const controller = new AbortController();
		run.interrupt = () => controller.abort();
		if ( run.interrupted ) controller.abort();
		try {
			const selected = resolveActiveSiteFromEntries( chat.entries );
			const remoteSite = selected?.remoteSite ?? chat.site?.id;
			const url = selected?.url ?? chat.site?.url;
			let activeSite: Promise< SiteInfo | undefined > | undefined;
			let author = person;
			let promptStarted = false;
			const result = await runChatResponders( {
				members,
				discovery: { siteId: remoteSite },
				readEntries: async () => {
					const latest = await chats.read( sessionId );
					if ( ! latest ) throw new Error( `Session ${ sessionId } not found` );
					return latest.entries;
				},
				saveMembers: ( roster ) =>
					chats.appendCustom( sessionId, 'studio.chat_members', { members: roster } ),
				context: {
					sessionId,
					prompt,
					images: options.images,
					mentions: options.mentions,
					author: person,
					inReplyTo: options.turnId,
					reply: options.reply,
					signal: controller.signal,
					append: ( entry ) => chats.append( sessionId, entry ),
					emit: ( event ) => {
						if ( event.type === 'message' )
							this.deliverSteer( run, event.message, person, () => {
								const started = promptStarted;
								promptStarted = true;
								return started;
							} );
						this.emit( run, event );
					},
					host: createLiveChatHost( {
						signIn,
						agentHost: this.host,
						wpCli: this.wpCli,
						getToken: async () => signIn.token,
						getActiveSite: () =>
							( activeSite ??= (
								remoteSite && url
									? isUnlaunchedPreview( signIn.token, remoteSite )
									: Promise.resolve( false )
							).then( ( unlaunchedPreview ) =>
								remoteSite && url
									? {
											name: selected?.name ?? chat.site!.name,
											path: '',
											running: true,
											remoteSite,
											url,
											unlaunchedPreview,
									  }
									: undefined
							) ),
						askUser: ( questions ) => this.askUser( run, questions, author, person ),
					} ),
				},
				beforeTurn: ( member, roster ) => {
					author = chatAuthor( member );
					promptStarted = false;
					return {
						setSteer: ( steer ) => {
							if ( roster.filter( ( item ) => item.kind === 'agent' ).length === 1 )
								run.steer = ( text, images ) => steer( text, images ) === true;
						},
					};
				},
				afterTurn: ( turn ) => {
					run.steer = undefined;
					galleryImportFailed ||= Boolean( turn.galleryImportFailed );
					for ( const { id } of run.steering.splice( 0 ) ) {
						this.emit( run, { type: 'steer.result', timestamp: nowIso(), id, delivered: false } );
					}
				},
			} );
			status = run.interrupted ? 'interrupted' : result.status;
			errorMessage = result.errorMessage;
		} catch ( error ) {
			status = run.interrupted ? 'interrupted' : 'error';
			errorMessage = error instanceof Error ? error.message : String( error );
			if ( status === 'error' ) {
				this.emit( run, { type: 'error', timestamp: nowIso(), message: errorMessage } );
			}
		} finally {
			for ( const { id } of run.steering ) {
				this.emit( run, { type: 'steer.result', timestamp: nowIso(), id, delivered: false } );
			}
			await chats
				.appendCustom( sessionId, 'studio.turn_closed', {
					status,
					...( galleryImportFailed ? { galleryImportFailed } : {} ),
					...( status === 'error' && errorMessage ? { errorMessage } : {} ),
				} )
				.catch( () => undefined );
			await chats.releaseLease( sessionId );
			this.emit( run, {
				type: 'turn.completed',
				timestamp: nowIso(),
				sessionId,
				status: status === 'interrupted' ? 'error' : status,
			} );
			this.runs.delete( run.runId );
			this.emit(
				run,
				status === 'interrupted'
					? { type: 'run.interrupted', timestamp: nowIso() }
					: {
							type: 'run.exited',
							timestamp: nowIso(),
							status: status === 'success' ? 'success' : 'error',
							code: status === 'success' ? 0 : 1,
					  }
			);
		}
	}

	// The prompt's own message comes first, then the steers in the order they were sent.
	private deliverSteer(
		run: Run,
		event: { type: string; message?: { role?: string } },
		person: ChatAuthor,
		promptStarted: () => boolean
	) {
		if ( event.type !== 'message_start' || event.message?.role !== 'user' ) return;
		const steered = promptStarted() ? run.steering.shift() : undefined;
		if ( ! steered ) return;
		const data: StudioUserPromptData = {
			author: person,
			text: steered.payload.displayMessage ?? steered.payload.prompt,
			source: 'steer',
			inputId: steered.id,
			reply: steered.payload.reply,
			attachments: buildChatAttachmentSummaries( steered.payload.images ?? [], [] ),
			visualAnnotations: steered.payload.visualAnnotations,
		};
		void this.chats.appendCustom( run.sessionId, 'studio.user_prompt', data );
		this.emit( run, {
			type: 'steer.result',
			timestamp: nowIso(),
			id: steered.id,
			delivered: true,
			prompt: data,
		} );
	}

	private async askUser(
		run: Run,
		questions: AskUserQuestion[],
		author: ChatAuthor,
		person: ChatAuthor
	): Promise< Record< string, string > > {
		for ( const question of questions ) {
			await this.chats.appendCustom( run.sessionId, 'studio.agent_question', {
				...question,
				author,
			} );
		}
		if ( run.interrupted ) return {};
		run.pendingQuestions = questions;
		run.questionRequestId = crypto.randomUUID();
		const answers = await new Promise< Record< string, string > >( ( resolve ) => {
			run.resolveAnswers = resolve;
			this.emit( run, {
				type: 'question.asked',
				timestamp: nowIso(),
				questions: questions.map( ( question ) => ( { ...question, author } ) ),
				questionRequestId: run.questionRequestId,
			} );
		} );
		run.pendingQuestions = [];
		run.pendingAnswers = undefined;
		run.questionRequestId = undefined;
		run.resolveAnswers = undefined;
		for ( const question of questions ) {
			const answer = answers[ question.question ];
			if ( answer?.trim() ) {
				await this.chats.appendCustom( run.sessionId, 'studio.user_prompt', {
					author: person,
					text: answer,
					source: 'ask_user',
				} );
			}
		}
		return answers;
	}
}
