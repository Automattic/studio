import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { APP_CLIENT } from '@studio/agent/core/clients';
import { runAutomationsWhenDue } from '@studio/agent/node/automations';
import { createAgentRunManager } from '@studio/agent/node/run-manager';
import { getExistingMainWindow } from 'src/main-window';
import { getTracksOriginEnv } from 'src/modules/cli/lib/execute-command';
import { agentTerminalsEnabled, getAgentTerminals } from 'src/modules/terminal/terminals';
import { applyAgentSettingsChange } from 'src/modules/user-settings/lib/ipc-handlers';
import { getBundledNodeBinaryPath, getCliPath } from 'src/storage/paths';
import type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';
import type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { UiControlResult } from '@studio/agent/protocol/ui-control';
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

const runManager = createAgentRunManager( {
	cliBinary: getCliPath(),
	nodeBinary: getBundledNodeBinaryPath(),
	surface: 'desktop',
	client: APP_CLIENT,
	// Resolved per run; without it the CLI child attributes desktop chat to `channel: studio-cli`.
	getTracksOrigin: getTracksOriginEnv,
	getTerminals: () => ( agentTerminalsEnabled() ? getAgentTerminals() : undefined ),
	emit: ( output ) => {
		// Nobody started an automation's run, so it shows in the window there is.
		const webContents = runWebContents.get( output.runId ) ?? getExistingMainWindow()?.webContents;
		if ( webContents && ! webContents.isDestroyed() ) {
			webContents.send( 'ai-agent-event', output.event );
		}
		if ( output.event.event.type === 'settings.changed' ) {
			void applyAgentSettingsChange( output.event.event.keys ).catch( ( error ) =>
				console.error( error )
			);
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
	threadEntryId?: string;
}

export async function startAgentRun(
	options: StartAgentRunOptions
): Promise< { runId: string; sessionId?: string } > {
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
	const input = {
		sessionId,
		prompt,
		displayMessage,
		images,
		files,
		visualAnnotations,
		turnId,
		reply,
	};
	const route = ( runId: string ) => {
		runWebContents.set( runId, webContents );
		webContents.once( 'destroyed', () => runManager.interruptAgentRun( runId ) );
	};
	if ( options.threadEntryId !== undefined ) {
		return runManager.startThreadReply(
			getSessionsDirectory(),
			options.threadEntryId,
			input,
			route
		);
	}
	const result = runManager.startAgentRun( input );
	route( result.runId );
	return result;
}

/** Runs the bots' automations when they're due, until the app quits. */
export const startAutomations = () => runAutomationsWhenDue( runManager, runManager.startAgentRun );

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

export function answerAgentUiRequest(
	runId: string,
	requestId: string,
	result: UiControlResult
): void {
	runManager.answerAgentUiRequest( runId, requestId, result );
}
