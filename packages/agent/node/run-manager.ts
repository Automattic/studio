import { sendThreadReply } from './sessions/manage';
import { loadAiSession } from './sessions/store';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { collectQuestionAnswers } from '@studio/agent/protocol/agent-events';
import type { ReplyReference } from '@studio/agent/protocol/reply-reference';
import { fork, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDevRun } from '@studio/common/lib/dev-run';
import { captureException } from '@studio/common/lib/error-reporting';
import { updateSessionMetadata } from '@studio/common/lib/session-metadata';
import { recordAgentRun, recordAgentSend, type AgentSurface } from '@studio/agent/node/agent-stats';
import {
	AGENT_TERMINALS_ENV,
	answerTerminalRequest,
	isTerminalRequest,
} from '@studio/agent/node/terminal-channel';
import type { AgentClient } from '@studio/providers';
import { validateStudioChatFiles } from '@studio/agent/protocol/chat-files';
import { validateStudioChatImages } from '@studio/agent/protocol/chat-images';
import { validateReplyReference } from '@studio/agent/protocol/reply-reference';
import { validateStudioVisualAnnotations } from '@studio/agent/protocol/visual-annotations';
import type { ActiveAgentRun, AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
import type {
	StudioAiSessionInputPayload,
	StudioChatImage,
} from '@studio/agent/protocol/chat-images';
import type { JsonEvent } from '@studio/agent/protocol/json-events';
import type { UiControlResult } from '@studio/agent/protocol/ui-control';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
import type { AgentTerminals } from '@studio/common/lib/terminal/types';

/**
 * Runs the Studio Code agent as a CLI child process: forks the CLI
 * (`code sessions resume …`), relays the agent's JSON transport events, owns the
 * run lifecycle (ids, ordering, interrupt policy), records usage stats, and
 * reports errors to Sentry.
 *
 * Two things are injected via {@link AgentRunManagerConfig}: which CLI binary to
 * fork, and how run output reaches the UI ({@link emit}). `surface` tags
 * telemetry so stat groups don't conflate.
 */

interface AgentRun {
	runId: string;
	sessionId: string;
	child: ChildProcess;
	interrupted: boolean;
	interruptAttempts: number;
	eventQueue: Promise< void >;
	startedAt: number;
	closed: Promise< void >;
	pendingSteers: Map< string, ( delivered?: boolean ) => void >;
	steeringRequests: Map< string, Promise< boolean > >;
	questionRequestId?: string;
	pendingAnswers?: Record< string, string >;
	pendingQuestions: NonNullable< ActiveAgentRun[ 'pendingQuestions' ] >;
}

// Everything a run produces for the UI. The host maps it to its transport
// (desktop → the `ai-agent-event` IPC channel; server → the SSE `agent` channel).
type RunManagerOutput = { kind: 'agent'; runId: string; event: AgentRunEvent };

export interface AgentRunManagerConfig {
	// Absolute path to the CLI entry to fork (e.g. `.../cli/main.mjs`).
	cliBinary: string;
	// Node binary to fork with. Defaults to `process.execPath`. The desktop
	// overrides this with its bundled Node (its own `execPath` is Electron).
	nodeBinary?: string;
	// Where run output goes. The host adapts this to its transport.
	emit: ( output: RunManagerOutput ) => void;
	// Telemetry surface, so desktop and `studio ui` stats stay distinct.
	surface: AgentSurface;
	// Where the user talks to the agent from, which the forked CLI tells the agent (`--client`).
	client: AgentClient;
	// `STUDIO_TRACKS_ORIGIN` for the forked CLI, which emits the chat events; without it they fall
	// back to `channel: studio-cli`. Called per fork, as the renderer can change. Unset by `studio ui`.
	getTracksOrigin?: () => string;
	// The app's terminals, which the agent then works in. Called per fork, as the user can turn
	// them off. Unset by `studio ui`, which has none.
	getTerminals?: () => ( () => Promise< AgentTerminals > ) | undefined;
}

interface StartAgentRunOptions {
	reply?: ReplyReference;
	turnId?: string;
	sessionId: string;
	prompt: string;
	displayMessage?: string;
	images?: StudioChatImage[];
	files?: StudioChatFileAttachment[];
	visualAnnotations?: StudioVisualAnnotationSummary[];
	// Runs this automation, which has its own message, if it's due.
	automation?: string;
}

export interface AgentRunManager {
	startAgentRun( options: StartAgentRunOptions ): { runId: string };
	startThreadReply(
		root: string,
		entryId: string,
		options: StartAgentRunOptions,
		onStart?: ( runId: string ) => void
	): Promise< { runId: string; sessionId: string } >;
	listActiveAgentRuns(): ActiveAgentRun[];
	steerAgentRun(
		runId: string,
		id: string,
		payload: StudioAiSessionInputPayload
	): Promise< boolean >;
	interruptAgentRun( runId: string ): void;
	answerAgentRun(
		runId: string,
		answers: Record< string, string >,
		questionRequestId?: string
	): void;
	// Hands the agent the app's answer to a `ui.request` event.
	answerAgentUiRequest( runId: string, requestId: string, result: UiControlResult ): void;
}

const INTERRUPT_FORCE_KILL_TIMEOUT_MS = 2000;

function nowIso(): string {
	return new Date().toISOString();
}

// Attachments can be large (base64 image data) or numerous, so we hand them to
// the CLI child via a temp JSON file rather than process args, which have a
// platform-dependent length cap. The dir is removed when the run exits.
function writeInputPayloadFile( payload: StudioAiSessionInputPayload ): {
	dir: string;
	path: string;
} {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-ai-run-' ) );
	const filePath = path.join( dir, 'input.json' );
	fs.writeFileSync( filePath, JSON.stringify( payload ), { encoding: 'utf8' } );
	return { dir, path: filePath };
}

export function createAgentRunManager( config: AgentRunManagerConfig ): AgentRunManager {
	const { cliBinary, nodeBinary, surface, client, getTracksOrigin, getTerminals } = config;

	// Two subprocesses resuming the same session id would race on the JSONL
	// recorder, so we reject the second one here.
	const runsBySessionId = new Map< string, AgentRun >();
	const runsById = new Map< string, AgentRun >();

	function sendEvent( run: AgentRun, event: AgentRunEvent[ 'event' ] ): void {
		config.emit( {
			kind: 'agent',
			runId: run.runId,
			event: { runId: run.runId, sessionId: run.sessionId, event },
		} );
	}

	function sendQueuedJsonEvent( run: AgentRun, event: JsonEvent ): void {
		if ( event.type === 'steer.result' ) {
			run.pendingSteers.get( event.id )?.( event.delivered );
			run.pendingSteers.delete( event.id );
		}
		if ( event.type === 'question.asked' && ! event.endsTurn ) {
			run.questionRequestId = crypto.randomUUID();
			run.pendingQuestions.push( ...event.questions );
			event = { ...event, questionRequestId: run.questionRequestId };
		}
		sendEvent( run, event );
	}

	function enqueueJsonEvent( run: AgentRun, event: JsonEvent ): void {
		run.eventQueue = run.eventQueue
			.then( () => sendQueuedJsonEvent( run, event ) )
			.catch( ( error ) => {
				sendEvent( run, {
					type: 'error',
					timestamp: nowIso(),
					message: error instanceof Error ? error.message : 'Failed to forward agent event',
				} );
			} );
	}

	function startAgentRun( options: StartAgentRunOptions ): { runId: string } {
		const {
			sessionId,
			prompt,
			displayMessage,
			images = [],
			files = [],
			visualAnnotations,
			turnId,
			reply,
			automation,
		} = options;

		if ( runsBySessionId.has( sessionId ) ) {
			throw new Error( `A run is already in progress for session ${ sessionId }` );
		}

		const runId = crypto.randomUUID();
		const startedAt = Date.now();
		const inputPayload =
			reply ||
			turnId ||
			images.length > 0 ||
			files.length > 0 ||
			( visualAnnotations?.length ?? 0 ) > 0
				? writeInputPayloadFile( {
						prompt,
						displayMessage,
						images,
						files,
						visualAnnotations,
						turnId,
						reply,
				  } )
				: undefined;
		const args = [ 'code', 'sessions', 'resume', sessionId ];
		if ( automation ) {
			args.push( '--automation', automation );
		} else if ( inputPayload ) {
			args.push( '--input-payload', inputPayload.path );
		} else {
			args.push( prompt );
		}
		args.push( '--json', '--avoid-telemetry', `--client=${ client.name }` );
		if ( displayMessage && ! inputPayload ) {
			args.push( '--display-message', displayMessage );
		}
		const terminals = getTerminals?.();
		const child = fork( cliBinary, args, {
			// Agent events arrive over the Node IPC channel (via `process.send`
			// in the child). stdout/stderr are ignored — the child's `emitEvent`
			// falls back to stdout only when IPC isn't available. In dev they are
			// inherited instead, so the child's logging (Tracks events, warnings)
			// reaches the terminal running the app.
			stdio: isDevRun()
				? [ 'ignore', 'inherit', 'inherit', 'ipc' ]
				: [ 'ignore', 'ignore', 'ignore', 'ipc' ],
			execPath: nodeBinary,
			// Don't inherit the host's own Node/V8 flags.
			execArgv: [],
			env: {
				...process.env,
				...( getTracksOrigin ? { STUDIO_TRACKS_ORIGIN: getTracksOrigin() } : {} ),
				[ AGENT_TERMINALS_ENV ]: terminals ? '1' : '',
			},
		} );

		const run: AgentRun = {
			runId,
			sessionId,
			child,
			interrupted: false,
			interruptAttempts: 0,
			eventQueue: Promise.resolve(),
			startedAt,
			closed: new Promise( ( resolve ) => child.once( 'close', () => resolve() ) ),
			pendingQuestions: [],
			pendingSteers: new Map(),
			steeringRequests: new Map(),
		};

		runsBySessionId.set( sessionId, run );
		runsById.set( runId, run );

		recordAgentSend( surface );

		child.on( 'spawn', () => {
			sendEvent( run, { type: 'run.started', timestamp: nowIso() } );
		} );

		child.on( 'message', ( message ) => {
			if ( isTerminalRequest( message ) ) {
				if ( terminals ) {
					void answerTerminalRequest( terminals, message ).then( ( response ) => {
						if ( child.connected ) {
							child.send( response );
						}
					} );
				}
				return;
			}
			// The CLI's `Logger` also writes to this IPC channel with a different
			// shape (`{ action, status, message }`) on error paths. Forward only
			// messages that look like the CLI JSON transport envelope.
			if (
				message &&
				typeof message === 'object' &&
				'type' in message &&
				message.type !== 'prompt.saved'
			) {
				enqueueJsonEvent( run, message as JsonEvent );
			}
		} );

		let cleaned = false;
		const cleanup = ( code: number | null ) => {
			if ( cleaned ) return;
			cleaned = true;

			runsBySessionId.delete( sessionId );
			runsById.delete( runId );

			recordAgentRun( surface, { interrupted: run.interrupted, code } );

			if ( inputPayload ) {
				fs.rm( inputPayload.dir, { recursive: true, force: true }, ( error ) => {
					if ( error ) {
						console.warn( 'Failed to clean AI session input payload', error );
					}
				} );
			}

			void run.eventQueue.finally( async () => {
				// A child can exit after saving an input but before acknowledging it.
				for ( const settle of run.pendingSteers.values() ) settle();
				run.pendingSteers.clear();
				// Opening the chat in any Studio app clears it. Written before
				// `run.exited` so the refetch that event triggers sees it.
				if ( ! run.interrupted ) {
					await updateSessionMetadata( run.sessionId, { unread: true } ).catch( captureException );
				}
				if ( run.interrupted ) {
					sendEvent( run, { type: 'run.interrupted', timestamp: nowIso() } );
				}
				sendEvent( run, {
					type: 'run.exited',
					timestamp: nowIso(),
					status: code === 0 ? 'success' : 'error',
					code,
				} );
			} );
		};

		child.on( 'error', ( error ) => {
			captureException( error );
			sendEvent( run, {
				type: 'error',
				timestamp: nowIso(),
				message: error.message || 'CLI subprocess failed to start',
			} );
		} );

		child.on( 'exit', cleanup );
		child.on( 'close', cleanup );

		return { runId };
	}

	function listActiveAgentRuns(): ActiveAgentRun[] {
		return Array.from( runsBySessionId.values() ).map( ( run ) => ( {
			runId: run.runId,
			sessionId: run.sessionId,
			startedAt: run.startedAt,
			phase: run.interrupted ? 'interrupting' : 'running',
			pendingQuestions: run.pendingQuestions,
			pendingAnswers: run.pendingAnswers,
			questionRequestId: run.questionRequestId,
		} ) );
	}

	function interruptAgentRun( runId: string ): void {
		const run = runsById.get( runId );
		if ( ! run ) {
			return;
		}
		run.interrupted = true;
		run.interruptAttempts += 1;

		// Second click escalates: the graceful path is in flight but evidently
		// not landing fast enough, so skip the grace period.
		if ( run.interruptAttempts > 1 ) {
			run.child.kill( 'SIGKILL' );
			return;
		}

		// First click: tell the child to interrupt via the Agent SDK and exit
		// cleanly (so the session recorder flushes). SIGTERM is swallowed by
		// module-level handlers that aren't wired to the SDK, so we use IPC.
		if ( run.child.connected ) {
			run.child.send( { type: 'interrupt' } );
			sendEvent( run, { type: 'run.interrupting', timestamp: nowIso() } );
			// Safety net: if the graceful path doesn't land quickly, force-kill
			// so the renderer can't get stuck in a busy state.
			setTimeout( () => {
				if ( runsById.get( runId ) === run && ! run.child.killed ) {
					run.child.kill( 'SIGKILL' );
				}
			}, INTERRUPT_FORCE_KILL_TIMEOUT_MS ).unref();
			return;
		}

		run.child.kill( 'SIGKILL' );
	}

	function answerAgentRun(
		runId: string,
		answers: Record< string, string >,
		questionRequestId?: string
	): void {
		const run = runsById.get( runId );
		// Older clients send only the run ID. A scoped answer never applies to a later request.
		if (
			! run ||
			! run.child.connected ||
			run.interrupted ||
			! run.pendingQuestions.length ||
			( questionRequestId !== undefined && questionRequestId !== run.questionRequestId )
		) {
			throw new Error( 'This question is no longer pending.' );
		}
		const complete = collectQuestionAnswers( run, answers );
		if ( ! complete ) return;
		run.child.send( { type: 'answer', answers: complete } );
		run.pendingAnswers = undefined;
		run.pendingQuestions = [];
		run.questionRequestId = undefined;
	}

	function steerAgentRun(
		runId: string,
		id: string,
		payload: StudioAiSessionInputPayload
	): Promise< boolean > {
		if ( typeof id !== 'string' || ! id || typeof payload?.prompt !== 'string' ) {
			return Promise.reject( new Error( 'A message and input ID are required.' ) );
		}
		const run = runsById.get( runId );
		if ( ! run || run.interrupted || ! run.child.connected ) return Promise.resolve( false );
		const existing = run.steeringRequests.get( id );
		if ( existing ) return existing;
		const images = validateStudioChatImages( payload.images );
		const input: StudioAiSessionInputPayload = {
			prompt: payload.prompt,
			displayMessage: payload.displayMessage,
			images,
			files: validateStudioChatFiles( payload.files ),
			reply: validateReplyReference( payload.reply ),
			visualAnnotations: validateStudioVisualAnnotations( payload.visualAnnotations, images ),
		};
		const request = new Promise< boolean >( ( resolve, reject ) => {
			run.pendingSteers.set( id, ( delivered ) => {
				if ( delivered === undefined )
					reject( new Error( 'Steering delivery could not be confirmed.' ) );
				else resolve( delivered );
			} );
			run.child.send( { type: 'steer', id, payload: input }, ( error ) => {
				if ( error ) {
					run.pendingSteers.delete( id );
					reject( error );
				}
			} );
		} );
		run.steeringRequests.set( id, request );
		void request.then(
			( delivered ) => {
				if ( ! delivered && run.steeringRequests.get( id ) === request )
					run.steeringRequests.delete( id );
			},
			() => {}
		);
		return request;
	}
	function answerAgentUiRequest( runId: string, requestId: string, result: UiControlResult ): void {
		const run = runsById.get( runId );
		// A run that ended has nobody waiting for the answer.
		if ( run?.child.connected && ! run.interrupted ) {
			run.child.send( { type: 'ui.result', requestId, result } );
		}
	}

	return {
		steerAgentRun,
		startAgentRun,
		listActiveAgentRuns,
		interruptAgentRun,
		answerAgentRun,
		answerAgentUiRequest,
		startThreadReply: ( root, entryId, options, onStart ) =>
			sendThreadReply( root, options.sessionId, entryId, async ( sessionId ) => {
				// A reply sent right after the first one waits for the bot to finish.
				await runsBySessionId.get( sessionId )?.closed;
				const turnId = options.turnId ?? crypto.randomUUID();
				const { runId } = startAgentRun( { ...options, sessionId, turnId } );
				const run = runsById.get( runId )!;
				const saved = new Promise< boolean >( ( resolve ) => {
					const onMessage = ( event: JsonEvent ) => {
						if ( event?.type === 'prompt.saved' && event.inputId === turnId ) {
							run.child.off( 'message', onMessage );
							resolve( true );
						}
					};
					run.child.on( 'message', onMessage );
					void run.closed.then( () => resolve( false ) );
				} );
				onStart?.( runId );
				if ( ! ( await saved ) ) {
					// A subprocess can exit after persisting the prompt but before IPC delivers it.
					const { entries } = await loadAiSession( root, sessionId );
					if (
						! entries.some(
							( entry ) =>
								isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
								entry.data?.inputId === turnId
						)
					) {
						throw new Error( 'The reply was not saved.' );
					}
				}
				return { runId, sessionId };
			} ),
	};
}
