import { SYNC_EVENTS } from '@studio/common/lib/cli-events';
import { canCancelSyncActivity, isCancelSyncMessage } from '@studio/common/lib/sync/cancel';
import { emitCliEvent } from 'cli/lib/daemon-client';
import { killAllLivePhpProcesses } from 'cli/lib/native-php/php-process';
import type { SyncActivity, SyncEvent } from '@studio/common/lib/sync/activity';

let latest: SyncEvent | undefined;
const cancelCleanups = new Set< () => Promise< unknown > >();

// Undoes, when the sync is cancelled, what a step would otherwise leave behind: cancelling exits
// the process, so `finally` blocks don't run. Returns a function that drops the cleanup.
export function onCancel( cleanup: () => Promise< unknown > ): () => void {
	cancelCleanups.add( cleanup );
	return () => cancelCleanups.delete( cleanup );
}

let cancelling = false;

/**
 * Whether the sync is being cancelled. The command keeps running until the process exits, so a
 * step failing because its PHP process was killed must not report or record that failure.
 */
export function isCancellingSync(): boolean {
	return cancelling;
}

function cleanUpAndExit( reported?: Promise< void > ) {
	cancelling = true;
	// First, so nothing keeps writing while the cleanups undo what it wrote, or holds files they
	// remove. Again before exiting, for a step the command started in between.
	killAllLivePhpProcesses();
	void Promise.allSettled( [
		reported,
		...[ ...cancelCleanups ].map( ( cleanup ) => cleanup() ),
	] ).finally( () => {
		killAllLivePhpProcesses();
		process.exit( 1 );
	} );
}

export function reportSyncActivity( siteId: string, activity: SyncActivity ): Promise< void > {
	// The command keeps running until the process exits, but the cancel is the outcome: a later
	// report would show the sync as running again, or failed.
	if ( cancelling ) {
		return Promise.resolve();
	}
	latest = { siteId, activity };
	return emitCliEvent( { event: SYNC_EVENTS.ACTIVITY, data: latest } );
}

/**
 * Hosts cancel a sync with `CANCEL_SYNC_MESSAGE`, or by terminating the CLI process running it.
 * Other SIGTERM listeners suppress Node's default exit, so exit here, unless the sync is past the
 * point where stopping is safe.
 *
 * Returns a function that stops listening for the host's message, which the command must call once
 * it's done: the listener holds the IPC channel open, so the process couldn't exit.
 */
export function exitOnCancel( abort?: AbortController ): () => void {
	// A host that quits mid-sync closes our output pipes. Writing to them would crash a sync that
	// has to finish, like a pull halfway through rewriting the local site.
	for ( const stream of [ process.stdout, process.stderr ] ) {
		stream.on( 'error', () => undefined );
	}
	const cancel = () => {
		if ( cancelling ) return;
		if ( ! latest ) {
			abort?.abort();
			cleanUpAndExit();
			return;
		}
		const { siteId, activity } = latest;
		if ( ! canCancelSyncActivity( activity ) ) {
			return;
		}
		abort?.abort();
		cleanUpAndExit(
			reportSyncActivity( siteId, {
				kind: 'cancelled',
				direction: activity.direction,
				provider: activity.provider,
			} )
		);
	};
	process.on( 'SIGTERM', cancel );
	const onMessage = ( message: unknown ) => {
		if ( isCancelSyncMessage( message ) ) {
			cancel();
		}
	};
	process.on( 'message', onMessage );
	return () => {
		process.off( 'message', onMessage );
	};
}
