import './platform';
import { createBrowserAgent } from '@studio/agent/browser';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { formatReplyPrompt } from '@studio/agent/protocol/reply-reference';
import { resolveActiveSiteFromEntries } from '@studio/agent/protocol/sessions/active-site';
import {
	resolveSessionModelForProvider,
	resolveSessionThinking,
} from '@studio/agent/protocol/sessions/model';
import {
	canUsePaidAiModels,
	fetchStudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import { getProvider, parseRemoteSite, type AiModelId, type ProviderId } from '@studio/providers';
import { wpcomAi } from '@studio/providers/wpcom/browser';
import { readSetting } from '../settings';
import { isMcpSite, isStarterDone, SiteMcp } from '../site-mcp';
import { applyStarter } from '../starter';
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
import type { StudioUserPromptData } from '@studio/agent/protocol/sessions/entry-types';
import type { TurnStatus } from '@studio/agent/protocol/sessions/types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { UserSkill } from '@studio/common/lib/user-skills';

export const AGENT_INSTRUCTIONS = 'agent-instructions';
export const AGENT_INSTRUCTIONS_ENABLED = 'agent-instructions-enabled';
export const SKILLS = 'skills';
export const PREFERENCES = 'preferences';

// The user's skills as the settings list them; each one's instructions are a setting of their own.
export interface StoredSkill {
	name: string;
	description: string;
	enabled: boolean;
}

interface Run {
	runId: string;
	sessionId: string;
	startedAt: number;
	interrupt?: () => void;
	steer?: ( text: string, images?: StudioAiSessionInputPayload[ 'images' ] ) => boolean;
	interrupted: boolean;
	pendingQuestions: AskUserQuestion[];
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

	async createSession( site?: ChatSite ) {
		const summary = await this.chats.create( site );
		if ( site ) {
			await this.chats.appendCustom( summary.id, 'studio.site_selected', {
				siteName: site.name,
				sitePath: '',
				remoteSite: site.id,
				url: site.url,
			} );
		}
		return summary;
	}

	async getActiveRuns(): Promise< ActiveAgentRun[] > {
		return [ ...this.runs.values() ].map( ( run ) => ( {
			runId: run.runId,
			sessionId: run.sessionId,
			startedAt: run.startedAt,
			phase: run.interrupted ? 'interrupting' : 'running',
			...( run.pendingQuestions.length ? { pendingQuestions: run.pendingQuestions } : {} ),
		} ) );
	}

	async setSessionModel( sessionId: string, model: AiModelId ) {
		await this.chats.append( sessionId, {
			type: 'model_change',
			provider: '',
			modelId: model,
		} as never );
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

	async answer( runId: string, answers: Record< string, string > ) {
		this.runs.get( runId )?.resolveAnswers?.( answers );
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
		// The caller subscribes with the run id it gets back, so events start after it has it.
		setTimeout( () => void this.execute( run, prompt, options ), 0 );
		return { runId: run.runId };
	}

	private emit( run: Run, event: AgentEvent ) {
		this.emitEvent( { runId: run.runId, sessionId: run.sessionId, event } );
	}

	private async execute(
		run: Run,
		prompt: string,
		options: Omit< StudioAiSessionInputPayload, 'prompt' >
	) {
		const { sessionId } = run;
		const { chats } = this;
		this.emit( run, { type: 'run.started', timestamp: nowIso() } );
		this.emit( run, { type: 'turn.started', timestamp: nowIso() } );
		let status: TurnStatus = 'success';
		let errorMessage: string | undefined;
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
			const quota = await fetchStudioAssistantQuota( signIn.token );
			const account = {
				connected: true as const,
				...getProvider( 'wpcom' ).account!.describe( signIn ),
			};
			const model = resolveSessionModelForProvider( chat.entries, 'wpcom', {
				canUsePaidModels: canUsePaidAiModels( quota, signIn.user.email ),
				account,
			} );
			const selected = resolveActiveSiteFromEntries( chat.entries );
			const remoteSite = selected?.remoteSite ?? chat.site?.id;
			const url = selected?.url ?? chat.site?.url;
			const activeSite: SiteInfo | undefined =
				remoteSite && url
					? { name: selected?.name ?? chat.site!.name, path: '', running: true, remoteSite, url }
					: undefined;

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

			const [ instructions, instructionsEnabled, skills, preferences ] = await Promise.all( [
				readSetting< string >( AGENT_INSTRUCTIONS ),
				readSetting< boolean >( AGENT_INSTRUCTIONS_ENABLED ),
				readSetting< StoredSkill[] >( SKILLS ),
				readSetting< { agentAutoMode?: boolean } >( PREFERENCES ),
			] );
			const userSkills: UserSkill[] = ( skills ?? [] )
				.filter( ( skill ) => skill.enabled )
				.map( ( { name, description } ) => ( { name, description, directory: name } ) );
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
					openMcpSite: async ( site ) => {
						const { provider, identifier } = parseRemoteSite( site );
						const id = Number( identifier );
						if ( provider !== 'wpcom' || ! id || ! url || ! ( await isMcpSite( id ) ) ) {
							return undefined;
						}
						// A starter whose setup stopped partway is finished first.
						if ( ! ( await isStarterDone( id ) ) ) {
							await applyStarter( signIn.token, { id, url }, activeSite?.name ?? 'My site' );
						}
						return new SiteMcp( () => this.signIn?.token, id, url );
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
						} ).finally( () => signingIn && connecting( false ) );
					},
				},
			} );
			let promptStarted = false;
			const turn = agent.runTurn( {
				sessionId,
				prompt: formatReplyPrompt( prompt, options.reply ),
				images: options.images,
				entries: chat.entries,
				append: ( entry ) => chats.append( sessionId, entry as never ),
				ai: await wpcomAi.model( signIn, model, { sessionId } ),
				thinking: resolveSessionThinking( chat.entries, model ),
				activeSite,
				userInstructions: instructionsEnabled === false ? undefined : instructions,
				userSkills,
				autoMode: preferences?.agentAutoMode,
				onAskUser: ( questions ) => this.askUser( run, questions ),
				onEvent: ( event ) => {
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
			}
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
					...( status === 'error' && errorMessage ? { errorMessage } : {} ),
				} )
				.catch( () => undefined );
			if ( leased ) {
				await chats.releaseLease( sessionId );
			}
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

	private async askUser(
		run: Run,
		questions: AskUserQuestion[]
	): Promise< Record< string, string > > {
		for ( const question of questions ) {
			await this.chats.appendCustom( run.sessionId, 'studio.agent_question', question );
		}
		run.pendingQuestions = questions;
		this.emit( run, { type: 'question.asked', timestamp: nowIso(), questions } );
		const answers = await new Promise< Record< string, string > >( ( resolve ) => {
			run.resolveAnswers = resolve;
		} );
		run.pendingQuestions = [];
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
