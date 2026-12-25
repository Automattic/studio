import { APP_CLIENT, CLI_CLIENT } from '@studio/agent/core/clients';
import {
	DEFAULT_PROVIDER_ID,
	getDefaultAiModel,
	type AgentClient,
	type AiModelId,
	type ProviderId,
} from '@studio/providers';
import { denyPrompts } from 'cli/ai/deny-prompts';
import { emitEvent, type TurnCompletedStatus } from 'cli/ai/json-events';
import { formatTosNoticeLines } from 'cli/lib/tos-notice';
import { formatUsageNoticeLines } from 'cli/lib/usage-notice';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { AskUserQuestion, SiteInfo } from '@studio/agent/node';
import type { StudioAiSessionInputPayload } from '@studio/agent/protocol/chat-images';

export interface AiOutputAdapter {
	currentProvider: ProviderId;
	currentModel: AiModelId;
	activeSite: SiteInfo | null;
	onSiteSelected: ( ( site: SiteInfo ) => void ) | null;
	onInterrupt: ( () => void ) | null;
	onSteer?: ( ( id: string, payload: StudioAiSessionInputPayload ) => Promise< boolean > ) | null;

	start(): void;
	stop(): void;
	showWelcome(): void;
	showTosNotice(): void;
	showUsageNotice(): void;
	showOnboarding(): void;
	showCapabilities(): void;
	showSuccess( message: string ): void;
	showProgress( message: string ): void;
	setBusy( active: boolean ): void;

	showInfo( message: string ): void;
	showError( message: string ): void;
	setStatusMessage( message: string | null ): void;
	setLoaderMessage( message: string, update?: boolean ): void;
	// The turn connects to the live site it works on, before the agent starts.
	setConnecting( connecting: boolean ): void;
	// The turn saves a checkpoint of this site, its first when `first`, or null once it's done.
	setSavingCheckpoint( saving: { siteId: string; first: boolean } | null ): void;

	beginAgentTurn( sessionId?: string ): void;
	endAgentTurn(): void;
	addUserMessage( text: string ): void;
	handleEvent( event: AgentSessionEvent ): void;

	waitForInput(): Promise< string >;
	askUser( questions: AskUserQuestion[] ): Promise< Record< string, string > >;
	openActiveSiteInBrowser(): Promise< boolean >;
}

export class JsonAdapter implements AiOutputAdapter {
	currentProvider: ProviderId = DEFAULT_PROVIDER_ID;
	currentModel: AiModelId = getDefaultAiModel( DEFAULT_PROVIDER_ID );
	activeSite: SiteInfo | null = null;
	onSiteSelected: ( ( site: SiteInfo ) => void ) | null = null;
	onInterrupt: ( () => void ) | null = null;
	onSteer: ( ( id: string, payload: StudioAiSessionInputPayload ) => Promise< boolean > ) | null =
		null;
	permissionResponse: Record< string, string > | null = null;

	private ipcMessageListener: ( ( message: unknown ) => void ) | null = null;
	private activeSessionId = '';

	constructor( private readonly client: AgentClient = CLI_CLIENT ) {}

	start(): void {
		// When forked from Studio, route the parent's IPC `interrupt` message
		// to onInterrupt. SIGTERM from the parent is swallowed by module-level
		// handlers (e.g. wordpress-server-manager), so we can't rely on signals.
		if ( typeof process.send !== 'function' ) {
			return;
		}
		this.ipcMessageListener = ( message ) => {
			if (
				message &&
				typeof message === 'object' &&
				'type' in message &&
				message.type === 'steer'
			) {
				const { id, payload } = message as { id?: string; payload?: StudioAiSessionInputPayload };
				if ( typeof id === 'string' && typeof payload?.prompt === 'string' ) {
					void ( this.onSteer?.( id, payload ) ?? Promise.resolve( false ) )
						.catch( () => false )
						.then( ( delivered ) => {
							if ( ! delivered )
								emitEvent( {
									type: 'steer.result',
									timestamp: new Date().toISOString(),
									id,
									delivered: false,
								} );
						} );
				}
				return;
			}
			if (
				message &&
				typeof message === 'object' &&
				( message as { type?: string } ).type === 'interrupt'
			) {
				this.onInterrupt?.();
			}
		};
		process.on( 'message', this.ipcMessageListener );
	}

	stop(): void {
		if ( this.ipcMessageListener ) {
			process.off( 'message', this.ipcMessageListener );
			this.ipcMessageListener = null;
		}
	}

	showWelcome(): void {
		// No-op in JSON mode
	}

	showTosNotice(): void {
		// Plain stderr keeps the NDJSON stdout stream clean; the caller already
		// gates on IPC mode, where the desktop app shows its own disclaimer.
		process.stderr.write( '\n' + formatTosNoticeLines().join( '\n' ) + '\n\n' );
	}

	showUsageNotice(): void {
		process.stderr.write( '\n' + formatUsageNoticeLines().join( '\n' ) + '\n\n' );
	}

	showOnboarding(): void {
		// No-op in JSON mode
	}

	showCapabilities(): void {
		// No-op in JSON mode
	}

	showSuccess( _message: string ): void {
		// No-op in JSON mode
	}

	showProgress( _message: string ): void {
		// No-op in JSON mode
	}

	setBusy( _active: boolean ): void {
		// No-op in JSON mode
	}

	showInfo( message: string ): void {
		emitEvent( { type: 'info', timestamp: new Date().toISOString(), message } );
	}

	showError( message: string ): void {
		emitEvent( { type: 'error', timestamp: new Date().toISOString(), message } );
	}

	setStatusMessage(): void {
		// No-op in JSON mode
	}

	setLoaderMessage( _message: string, _update?: boolean ): void {
		// No-op in JSON mode
	}

	setConnecting( connecting: boolean ): void {
		emitEvent( { type: 'site.connecting', timestamp: new Date().toISOString(), connecting } );
	}

	setSavingCheckpoint( saving: { siteId: string; first: boolean } | null ): void {
		emitEvent( { type: 'checkpoint.saving', timestamp: new Date().toISOString(), saving } );
	}

	beginAgentTurn( sessionId?: string ): void {
		this.activeSessionId = sessionId ?? '';
		emitEvent( { type: 'turn.started', timestamp: new Date().toISOString() } );
	}

	setBot( bot?: { id: string; name: string } ): void {
		emitEvent( { type: 'bot.turn', timestamp: new Date().toISOString(), bot } );
	}

	endAgentTurn(): void {
		// turn.completed is emitted separately with its status
	}

	addUserMessage( _text: string ): void {
		// No-op in JSON mode — the service already knows the message it sent
	}

	handleEvent( event: AgentSessionEvent ): void {
		// Each delta includes the whole message so far. The app's streamingReplyEntry
		// only displays text until message_end. Other clients get every event.
		if (
			event.type === 'message_update' &&
			this.client.name === APP_CLIENT.name &&
			typeof process.send === 'function'
		) {
			const kind = event.assistantMessageEvent.type;
			if ( kind === 'toolcall_delta' || kind === 'thinking_delta' ) {
				return;
			}
		}
		emitEvent( { type: 'message', timestamp: new Date().toISOString(), message: event } );
	}

	emitTurnCompleted(
		status: TurnCompletedStatus,
		sessionId: string,
		result?: { turnId: string; edits?: number }
	): void {
		emitEvent( {
			type: 'turn.completed',
			timestamp: new Date().toISOString(),
			sessionId,
			status,
			...result,
		} );
	}

	waitForInput(): Promise< string > {
		throw new Error( 'waitForInput is not available in JSON mode' );
	}

	async askUser( questions: AskUserQuestion[] ): Promise< Record< string, string > > {
		// If a permission response was pre-supplied (e.g. from desktop app),
		// return it immediately instead of pausing.
		if ( this.permissionResponse ) {
			const response = this.permissionResponse;
			this.permissionResponse = null;
			return response;
		}

		this.emitQuestions( questions );

		// When forked from a Studio app, wait for answers to come back over the Node IPC
		// channel. A standalone `--json` run (piped through a shell) has no one to answer,
		// so the question is declined and the turn goes on.
		if ( typeof process.send === 'function' ) {
			return new Promise< Record< string, string > >( ( resolve ) => {
				const onMessage = ( message: unknown ) => {
					if (
						message &&
						typeof message === 'object' &&
						( message as { type?: string } ).type === 'answer'
					) {
						const answers = ( message as { answers?: Record< string, string > } ).answers;
						process.off( 'message', onMessage );
						resolve( answers ?? {} );
					}
				};
				process.on( 'message', onMessage );
			} );
		}

		return denyPrompts( questions );
	}

	private emitQuestions( questions: AskUserQuestion[], endsTurn = false ): void {
		emitEvent( {
			type: 'question.asked',
			timestamp: new Date().toISOString(),
			questions: questions.map( ( q ) => ( {
				question: q.question,
				options: q.options,
				multiSelect: q.multiSelect,
				...( q.confirmation ? { confirmation: q.confirmation } : {} ),
			} ) ),
			...( endsTurn ? { endsTurn } : {} ),
		} );
	}

	// A Studio app is attached: it shows the questions in the chat, and the user's next message
	// answers them.
	get showsQuestionsInChat(): boolean {
		return typeof process.send === 'function';
	}

	showQuestions( questions: AskUserQuestion[] ): void {
		this.emitQuestions( questions, true );
	}

	// No app is attached to answer what the agent asks, and no answer was passed in.
	get unattended(): boolean {
		return ! this.permissionResponse && typeof process.send !== 'function';
	}

	openActiveSiteInBrowser(): Promise< boolean > {
		throw new Error( 'openActiveSiteInBrowser is not available in JSON mode' );
	}
}
