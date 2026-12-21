import { createAgentRunManager } from '@studio/agent/node/run-manager';
import { getTracksOriginEnv } from 'src/modules/cli/lib/execute-command';
import { getBundledNodeBinaryPath, getCliPath } from 'src/storage/paths';
import type { ActiveAgentRun, AgentEvent } from '@studio/agent/protocol/agent-events';
import type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
import type { WebContents } from 'electron';

/**
 * Desktop binding for the shared agent run-manager
 * (`@studio/agent/node/run-manager`). The fork, lifecycle, stats and
 * error reporting all live in the shared core; this module only
 * supplies the desktop's two host specifics — the bundled CLI/Node binaries and
 * the IPC transport — plus per-run routing. The `studio ui` server wires the
 * same core to SSE instead.
 */

// The renderer that started each run, keyed by the unique runId so overlapping
// runs on the same session (interrupt-then-restart, or a rejected double-send)
// never clobber each other's routing.
const runWebContents = new Map< string, WebContents >();
// Runs Main starts itself, with no window, that wait for the agent's reply.
const runListeners = new Map< string, ( event: AgentEvent ) => void >();

const runManager = createAgentRunManager( {
	cliBinary: getCliPath(),
	nodeBinary: getBundledNodeBinaryPath(),
	surface: 'desktop',
	// Resolved per run; without it the CLI child attributes desktop chat to `channel: studio-cli`.
	getTracksOrigin: getTracksOriginEnv,
	emit: ( output ) => {
		runListeners.get( output.runId )?.( output.event.event );
		const webContents = runWebContents.get( output.runId );
		if ( webContents && ! webContents.isDestroyed() ) {
			webContents.send( 'ai-agent-event', output.event );
		}
		// The run is over once it exits; drop its mapping so a destroyed window
		// doesn't linger.
		if ( output.event.event.type === 'run.exited' ) {
			runWebContents.delete( output.runId );
		}
	},
} );

export interface StartAgentRunOptions {
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
	turnId?: string;
	sessionId: string;
	prompt: string;
	displayMessage?: string;
	images?: StudioChatImage[];
	files?: StudioChatFileAttachment[];
	visualAnnotations?: StudioVisualAnnotationSummary[];
	webContents: WebContents;
}

export function startAgentRun( options: StartAgentRunOptions ): { runId: string } {
	const {
		sessionId,
		prompt,
		displayMessage,
		images,
		files,
		visualAnnotations,
		webContents,
		turnId,
		reply,
	} = options;
	// `startAgentRun` forks the child and returns its id synchronously; the
	// child's first event arrives async (next tick), so registering the route
	// after a successful start — keyed by the unique runId — is in time, and a
	// rejected start (e.g. a concurrent run on the same session) never touches
	// another run's routing.
	const result = runManager.startAgentRun( {
		sessionId,
		prompt,
		displayMessage,
		images,
		files,
		visualAnnotations,
		turnId,
		reply,
	} );
	runWebContents.set( result.runId, webContents );
	// Abort the run if the window that started it goes away.
	webContents.once( 'destroyed', () => runManager.interruptAgentRun( result.runId ) );
	return result;
}

export function listActiveAgentRuns(): ActiveAgentRun[] {
	return runManager.listActiveAgentRuns();
}

export function steerAgentRun(
	runId: string,
	id: string,
	payload: import('@studio/agent/protocol/chat-images').StudioAiSessionInputPayload
): Promise< boolean > {
	return runManager.steerAgentRun( runId, id, payload );
}

export function interruptAgentRun( runId: string ): void {
	runManager.interruptAgentRun( runId );
}

export function answerAgentRun(
	runId: string,
	answers: Record< string, string >,
	questionRequestId?: string
): void {
	runManager.answerAgentRun( runId, answers, questionRequestId );
}

function assistantText( event: AgentEvent ): string | undefined {
	if ( event.type !== 'message' || event.message.type !== 'message_end' ) return;
	const { message } = event.message;
	if ( message.role !== 'assistant' ) return;
	return message.content
		.flatMap( ( part ) => ( part.type === 'text' ? [ part.text ] : [] ) )
		.join( '' );
}

// Runs one turn with no window attached and resolves to the agent's last reply.
export function runAgentTurn( {
	sessionId,
	prompt,
	signal,
}: {
	sessionId: string;
	prompt: string;
	signal?: AbortSignal;
} ): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		let reply = '';
		let failure: string | undefined;
		const { runId } = runManager.startAgentRun( { sessionId, prompt } );
		const abort = () => runManager.interruptAgentRun( runId );
		signal?.addEventListener( 'abort', abort, { once: true } );
		runListeners.set( runId, ( event ) => {
			const text = assistantText( event );
			if ( text ) reply = text;
			if ( event.type === 'error' ) failure = event.message;
			// Nobody is at a window to answer, so a question that holds the run ends it.
			if ( event.type === 'question.asked' && ! event.endsTurn ) {
				failure = 'Studio needs an answer in the app to continue.';
				abort();
			}
			if ( event.type === 'turn.completed' && event.status === 'error' ) {
				failure ??= 'The agent run failed.';
			}
			if ( event.type !== 'run.exited' ) return;
			runListeners.delete( runId );
			signal?.removeEventListener( 'abort', abort );
			if ( failure || event.status === 'error' || signal?.aborted ) {
				reject( new Error( failure ?? 'The agent run stopped.' ) );
			} else {
				resolve( reply );
			}
		} );
	} );
}
