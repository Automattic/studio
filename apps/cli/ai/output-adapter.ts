import {
	DEFAULT_PROVIDER_ID,
	getDefaultAiModel,
	type AiModelId,
	type ProviderId,
} from '@studio/providers';
import { __ } from '@wordpress/i18n';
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
	// The bots' WordPress is being set up, before anyone answers.
	setPreparingBots( preparing: boolean ): void;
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

	// Nobody typed this run's message, so nobody waits to answer what the agent asks.
	isAutomation = false;

	private ipcMessageListener: ( ( message: unknown ) => void ) | null = null;
	private activeSessionId = '';
	private readonly interrupted = new AbortController();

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
				this.interrupted.abort();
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

	setPreparingBots( preparing: boolean ): void {
		emitEvent( { type: 'bots.preparing', timestamp: new Date().toISOString(), preparing } );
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
		// Forward the event verbatim so the desktop main process can re-derive
		// state without loading the JSONL itself. The wire keeps the existing
		// `'message'` envelope, with a native AgentSessionEvent as the payload.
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

	emitPromptSuggested( text: string ): void {
		emitEvent( { type: 'prompt.suggested', timestamp: new Date().toISOString(), text } );
	}

	waitForInput(): Promise< string > {
		throw new Error( 'waitForInput is not available in JSON mode' );
	}

	// Rejects when nobody will answer any more: the run was stopped, or the Studio app is gone.
	async askUser( questions: AskUserQuestion[] ): Promise< Record< string, string > > {
		// If a permission response was pre-supplied (e.g. from desktop app),
		// return it immediately instead of pausing.
		if ( this.permissionResponse ) {
			const response = this.permissionResponse;
			this.permissionResponse = null;
			return response;
		}

		if ( this.isAutomation ) {
			return denyPrompts( questions );
		}

		const { signal } = this.interrupted;
		const stopped = () => new Error( __( 'Stopped before an answer.' ) );
		if ( signal.aborted || process.connected === false ) {
			throw stopped();
		}

		this.emitQuestions( questions );

		// When forked from a Studio app, wait for answers to come back over the Node IPC
		// channel. A standalone `--json` run (piped through a shell) has no one to answer,
		// so the question is declined and the turn goes on.
		if ( typeof process.send === 'function' ) {
			return new Promise< Record< string, string > >( ( resolve, reject ) => {
				const stopListening = () => {
					process.off( 'message', onMessage );
					process.off( 'disconnect', onDisconnect );
					signal.removeEventListener( 'abort', onStop );
				};
				const onStop = () => {
					stopListening();
					reject( stopped() );
				};
				const onDisconnect = () => {
					// Ends the turn too, which nobody can follow or stop now.
					this.onInterrupt?.();
					onStop();
				};
				const onMessage = ( message: unknown ) => {
					if (
						message &&
						typeof message === 'object' &&
						( message as { type?: string } ).type === 'answer'
					) {
						const answers = ( message as { answers?: Record< string, string > } ).answers;
						stopListening();
						resolve( answers ?? {} );
					}
				};
				process.on( 'message', onMessage );
				process.on( 'disconnect', onDisconnect );
				signal.addEventListener( 'abort', onStop );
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
		return typeof process.send === 'function' && ! this.isAutomation;
	}

	showQuestions( questions: AskUserQuestion[] ): void {
		this.emitQuestions( questions, true );
	}

	// Nobody is there to answer what the agent asks, and no answer was passed in.
	get unattended(): boolean {
		return ! this.permissionResponse && ! this.showsQuestionsInChat;
	}

	openActiveSiteInBrowser(): Promise< boolean > {
		throw new Error( 'openActiveSiteInBrowser is not available in JSON mode' );
	}
}
