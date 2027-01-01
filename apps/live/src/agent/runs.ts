import './platform';
import { createBrowserAgent, undoGalleryEdit } from '@studio/agent/browser';
import { APP_CLIENT } from '@studio/agent/core/clients';
import { readTurnChat, suggestPrompt } from '@studio/agent/core/suggest-prompt';
import { pendingGalleryChange } from '@studio/agent/protocol/gallery-edit';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { collectQuestionAnswers } from '@studio/agent/protocol/agent-events';
import { formatReplyPrompt } from '@studio/agent/protocol/reply-reference';
import { resolveSkillFromPrompt } from '@studio/agent/protocol/slash-commands';
import {
	getSessionSiteAgent,
	resolveActiveSiteFromEntries,
} from '@studio/agent/protocol/sessions/active-site';
import {
	resolveSessionModelForProvider,
	resolveSessionThinking,
} from '@studio/agent/protocol/sessions/model';
import { captureException } from '@studio/common/lib/error-reporting';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { getAiTracksIdentity } from '@studio/common/lib/tracks-identity';
import {
	canUsePaidAiModels,
	fetchStudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import {
	getCheapAiModel,
	getDesignAiModel,
	getProvider,
	parseRemoteSite,
	type AiModelId,
	type ProviderId,
} from '@studio/providers';
import { createSiteAgentConnection, wpcomAi } from '@studio/providers/wpcom/browser';
import { isUnlaunchedPreview } from '../sites';
import { expectedError } from '../error-reporting';
import { readAgentSettings } from '../user-settings';
import { openSite, type WpCliAsset } from '../ssh';
import { createLiveAgentHost } from './host';
import type { ChatSite, LiveChats } from '../chats';
import type { LiveSignIn } from '../auth';
import type { AskUserQuestion, SiteInfo, StudioAgentHost } from '@studio/agent/browser';
import type {
	ActiveAgentRun,
	AgentEvent,
	AgentRunEvent,
} from '@studio/agent/protocol/agent-events';
import type { StudioChatArtifactData } from '@studio/agent/protocol/chat-artifacts';
import type { StudioAiSessionInputPayload } from '@studio/agent/protocol/chat-images';
import type {
	StudioUserPromptData,
	StudioTurnClosedData,
} from '@studio/agent/protocol/sessions/entry-types';
import type { SiteAgentSelection, TurnStatus } from '@studio/agent/protocol/sessions/types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { UserSkill } from '@studio/common/lib/user-skills';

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

	async createSession( site?: ChatSite & { siteAgent?: { agentId: string; model?: string } } ) {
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
			// The site's own agent answers this chat in place of Studio's model.
			if ( site.siteAgent ) {
				await this.chats.appendCustom( summary.id, 'studio.site_agent', {
					siteId: site.id,
					agentId: site.siteAgent.agentId,
					model: site.siteAgent.model,
				} );
			}
		}
		void this.host.tracks.record( TRACKS_EVENTS.CODE_SESSION_CREATED, {
			...getAiTracksIdentity( summary.id ),
			has_site: Boolean( site ),
		} );
		return summary;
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

	async setSessionSiteAgent( sessionId: string, selection: SiteAgentSelection ) {
		const chat = await this.chats.read( sessionId );
		const remoteSite =
			chat && ( resolveActiveSiteFromEntries( chat.entries )?.remoteSite ?? chat.site?.id );
		if ( ! remoteSite ) {
			throw new Error( `Session ${ sessionId } has no remote site` );
		}
		await this.chats.appendCustom( sessionId, 'studio.site_agent', {
			...selection,
			siteId: remoteSite,
		} );
	}

	// Switch only the model of the currently selected site agent.
	async setSessionSiteAgentModel( sessionId: string, model: string ) {
		const chat = await this.chats.read( sessionId );
		const remoteSite =
			chat && ( resolveActiveSiteFromEntries( chat.entries )?.remoteSite ?? chat.site?.id );
		const siteAgent = remoteSite ? getSessionSiteAgent( chat.entries, remoteSite ) : undefined;
		if ( ! siteAgent ) {
			throw new Error( `Session ${ sessionId } has no site agent` );
		}
		await this.chats.appendCustom( sessionId, 'studio.site_agent', { ...siteAgent, model } );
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
			throw expectedError( 'This question is no longer pending.' );
		}
		const complete = collectQuestionAnswers( run, answers );
		if ( complete ) run.resolveAnswers( complete );
	}

	// Hands the running turn a message to read at its next step. False when the turn can't take it.
	async steer( runId: string, id: string, payload: StudioAiSessionInputPayload ) {
		const run = this.runs.get( runId );
		const text = formatReplyPrompt( payload.prompt, payload.reply );
		if ( ! run?.steer?.( text, payload.images ) ) {
			return false;
		}
		run.steering.push( { id, payload, text } );
		return true;
	}

	async undoGalleryEdit( sessionId: string, id: string ): Promise< boolean > {
		if ( ! this.signIn || [ ...this.runs.values() ].some( ( run ) => run.sessionId === sessionId ) )
			return false;
		await this.chats.takeLease( sessionId );
		try {
			const chat = await this.chats.read( sessionId );
			if ( ! chat ) return false;
			const saved = pendingGalleryChange( chat.entries, id );
			const selected = resolveActiveSiteFromEntries( chat.entries );
			const url = selected?.url ?? chat.site?.url;
			if ( ! saved || ! url || saved.siteId !== ( selected?.remoteSite ?? chat.site?.id ) )
				return false;
			const { provider, identifier } = parseRemoteSite( saved.siteId );
			if ( provider !== 'wpcom' || ! identifier ) return false;
			const liveSite = await openSite(
				this.signIn.token,
				{ id: Number( identifier ), url },
				this.wpCli
			);
			if ( ! liveSite ) return false;
			try {
				if (
					! ( await undoGalleryEdit( { host: this.host, liveSite }, liveSite.path, saved.change ) )
				)
					return false;
				await this.chats.appendCustom( sessionId, 'studio.gallery_undone', { id } );
				return true;
			} finally {
				await liveSite.close();
			}
		} finally {
			await this.chats.releaseLease( sessionId );
		}
	}

	async continueSession(
		sessionId: string,
		prompt: string,
		options: Omit< StudioAiSessionInputPayload, 'prompt' > = {}
	): Promise< { runId: string } > {
		if ( [ ...this.runs.values() ].some( ( run ) => run.sessionId === sessionId ) ) {
			throw expectedError( 'This conversation is already running.' );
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
				throw expectedError( 'Log in to WordPress.com to use Studio Code.' );
			}
			await chats.takeLease( sessionId );
			leased = true;
			const chat = await chats.read( sessionId );
			if ( ! chat ) {
				throw new Error( `Session ${ sessionId } not found` );
			}
			const quota = await fetchStudioAssistantQuota( signIn.token );
			const account = {
				connected: true as const,
				...getProvider( 'wpcom' ).account!.describe( signIn ),
			};
			const model = resolveSessionModelForProvider( chat.entries, 'wpcom', {
				canUsePaidModels: canUsePaidAiModels( quota, signIn.user.email ),
				account,
			} );
			await chats.appendCustom( sessionId, 'studio.session_context', { model } );
			const turnId = options.turnId ?? crypto.randomUUID();
			await chats.appendCustom( sessionId, 'studio.user_prompt', {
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
				() => void this.execute( run, prompt, { ...options, turnId }, signIn, chat, model ),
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
		model: AiModelId
	) {
		const { sessionId } = run;
		const { chats } = this;
		this.emit( run, { type: 'run.started', timestamp: nowIso() } );
		this.emit( run, { type: 'turn.started', timestamp: nowIso() } );
		let status: TurnStatus = 'success';
		let errorMessage: string | undefined;
		let galleryImportFailed = false;
		let galleryUpdate: StudioTurnClosedData[ 'galleryUpdate' ];
		// The user's next message, for the composer to offer once the turn is over.
		let suggesting: Promise< string | undefined > | undefined;
		const thinking = resolveSessionThinking( chat.entries, model );
		// The same props as the CLI's chat events. Chats here run on WordPress.com's tiers.
		const tracksProps = {
			turn_id: options.turnId,
			...getAiTracksIdentity( sessionId ),
			provider: 'wpcom',
			connection_method: getProvider( 'wpcom' ).account?.methods[ 0 ]?.id,
			model,
			model_family: 'studio',
			thinking: thinking ?? 'default',
		};
		try {
			const selected = resolveActiveSiteFromEntries( chat.entries );
			const remoteSite = selected?.remoteSite ?? chat.site?.id;
			const siteAgent = remoteSite ? getSessionSiteAgent( chat.entries, remoteSite ) : undefined;
			const url = selected?.url ?? chat.site?.url;
			const [ settings, unlaunchedPreview ] = await Promise.all( [
				readAgentSettings(),
				remoteSite && url ? isUnlaunchedPreview( signIn.token, remoteSite ) : false,
			] );
			void this.host.tracks.record( TRACKS_EVENTS.CODE_MESSAGE_SENT, {
				...tracksProps,
				ability_name: resolveSkillFromPrompt( prompt ),
				has_images: Boolean( options.images?.length ),
				has_files: false,
			} );
			const activeSite: SiteInfo | undefined =
				remoteSite && url
					? {
							name: selected?.name ?? chat.site!.name,
							path: '',
							running: true,
							remoteSite,
							url,
							unlaunchedPreview,
					  }
					: undefined;

			const userSkills: UserSkill[] = settings.skills.map( ( { name, description } ) => ( {
				name,
				description,
				directory: name,
			} ) );
			const agent = createBrowserAgent( {
				host: {
					...this.host,
					ui: {
						showArtifact: async ( artifact: StudioChatArtifactData ) => {
							await chats.appendCustom( sessionId, 'studio.chat_artifact', artifact );
							this.emit( run, { type: 'chat.artifact', timestamp: nowIso(), artifact } );
						},
						reloadPreview: () => this.emit( run, { type: 'preview.reload', timestamp: nowIso() } ),
					},
					openLiveSite: async ( site ) => {
						const { provider, identifier } = parseRemoteSite( site );
						if ( provider !== 'wpcom' || ! identifier || ! url ) {
							return undefined;
						}
						let signingIn = false;
						const connecting = ( on: boolean ) =>
							this.emit( run, { type: 'site.connecting', timestamp: nowIso(), connecting: on } );
						return openSite( signIn.token, { id: Number( identifier ), url }, this.wpCli, () => {
							signingIn = true;
							connecting( true );
						} )
							.catch( ( error ) => {
								// The tool that opened it hands the model the message, and nobody else.
								captureException( error );
								throw error;
							} )
							.finally( () => signingIn && connecting( false ) );
					},
				},
			} );
			let promptStarted = false;
			let turnMessages: Parameters< typeof readTurnChat >[ 0 ] = [];
			const ai = siteAgent
				? createSiteAgentConnection(
						{ token: signIn.token, blogId: Number( parseRemoteSite( remoteSite! ).identifier ) },
						{ agentId: siteAgent.agentId, sessionId, model: siteAgent.model, client: APP_CLIENT }
				  )
				: await wpcomAi.model( signIn, model, { sessionId } );
			const turn = agent.runTurn( {
				liveGalleryEdit:
					! siteAgent && options.reply?.sessionId === sessionId
						? {
								entryId: options.reply.entryId,
								turnId: options.turnId,
								onUpdated: ( update ) => {
									if ( remoteSite ) galleryUpdate = { ...update, siteId: remoteSite };
								},
								onImportFailed: () => {
									galleryImportFailed = true;
								},
						  }
						: undefined,
				sessionId,
				prompt: formatReplyPrompt( prompt, options.reply ),
				images: options.images,
				entries: chat.entries,
				append: ( entry ) => chats.append( sessionId, entry ),
				ai,
				designAi: await wpcomAi.model(
					signIn,
					getDesignAiModel( 'wpcom', getProvider( 'wpcom' ).account!.describe( signIn ) ) ?? model,
					{ sessionId }
				),
				thinking,
				activeSite,
				userInstructions: settings.instructions,
				client: APP_CLIENT,
				userSkills,
				autoMode: settings.autoMode,
				onAskUser: ( questions ) => this.askUser( run, questions ),
				onEvent: ( event ) => {
					// Each update copies the whole message to every tab. Until message_end,
					// streamingReplyEntry only shows text.
					if ( event.type === 'message_update' ) {
						const kind = event.assistantMessageEvent.type;
						if ( kind === 'thinking_delta' || kind === 'toolcall_delta' ) return;
					}
					// The prompt's own message comes first, then the steers in the order they were sent.
					if ( event.type === 'message_start' && event.message.role === 'user' ) {
						const steered = promptStarted ? run.steering.shift() : undefined;
						promptStarted = true;
						if ( steered ) {
							const data: StudioUserPromptData = {
								text: steered.payload.displayMessage ?? steered.payload.prompt,
								source: 'steer',
								inputId: steered.id,
								reply: steered.payload.reply,
								attachments: buildChatAttachmentSummaries( steered.payload.images ?? [], [] ),
								visualAnnotations: steered.payload.visualAnnotations,
							};
							void chats.appendCustom( sessionId, 'studio.user_prompt', data );
							this.emit( run, {
								type: 'steer.result',
								timestamp: nowIso(),
								id: steered.id,
								delivered: true,
								prompt: data,
							} );
						}
					}
					if ( event.type === 'agent_end' ) turnMessages = event.messages;
					this.emit( run, { type: 'message', timestamp: nowIso(), message: event as never } );
				},
			} );
			run.interrupt = turn.interrupt;
			run.steer = turn.steer;
			// Stopped while the turn was being set up.
			if ( run.interrupted ) {
				turn.interrupt();
			}
			const { failure } = await turn.result;
			if ( run.interrupted ) {
				status = 'interrupted';
			} else if ( failure !== undefined ) {
				status = 'error';
				errorMessage = failure || undefined;
			} else if ( ! siteAgent && settings.promptSuggestions ) {
				const cheapModel = getCheapAiModel( 'wpcom', model );
				suggesting = cheapModel
					? Promise.resolve(
							cheapModel === model ? ai : wpcomAi.model( signIn, cheapModel, { sessionId } )
					  )
							.then( ( cheapAi ) =>
								suggestPrompt( cheapAi, readTurnChat( turnMessages, 'WordPress Studio' ) )
							)
							.catch( () => undefined )
					: undefined;
			}
		} catch ( error ) {
			status = run.interrupted ? 'interrupted' : 'error';
			errorMessage = error instanceof Error ? error.message : String( error );
			if ( status === 'error' ) {
				captureException( error );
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
					...( galleryUpdate && { galleryUpdate } ),
					...( status === 'error' && errorMessage ? { errorMessage } : {} ),
				} )
				.catch( () => undefined );
			await chats.releaseLease( sessionId );
			void this.host.tracks.record( TRACKS_EVENTS.CODE_TURN_COMPLETED, {
				...tracksProps,
				outcome: status,
				duration_ms: Date.now() - run.startedAt,
			} );
			this.emit( run, {
				type: 'turn.completed',
				timestamp: nowIso(),
				sessionId,
				status: status === 'interrupted' ? 'error' : status,
			} );
			const suggestion = await suggesting;
			if ( suggestion ) {
				this.emit( run, { type: 'prompt.suggested', timestamp: nowIso(), text: suggestion } );
			}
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

	private async askUser(
		run: Run,
		questions: AskUserQuestion[]
	): Promise< Record< string, string > > {
		for ( const question of questions ) {
			await this.chats.appendCustom( run.sessionId, 'studio.agent_question', question );
		}
		run.pendingQuestions = questions;
		run.questionRequestId = crypto.randomUUID();
		const answers = await new Promise< Record< string, string > >( ( resolve ) => {
			run.resolveAnswers = resolve;
			this.emit( run, {
				type: 'question.asked',
				timestamp: nowIso(),
				questions,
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
					text: answer,
					source: 'ask_user',
				} );
			}
		}
		return answers;
	}
}
