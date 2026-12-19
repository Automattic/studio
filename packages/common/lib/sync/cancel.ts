import {
	PreviewCommandLoggerAction,
	PullCommandLoggerAction,
	SyncCommandLoggerAction,
} from '@studio/common/logger-actions';
import type { SyncActivity } from '@studio/common/lib/sync/activity';
import type { PushPhase } from '@studio/common/types/sync';

// Kept free of Node imports so the renderers can share these helpers with the
// main process and the `studio ui` server.

// A cancelled sync rejects with this message. Class identity is lost crossing
// IPC and HTTP, so the message is the wire format — see `isSyncCancelledError`.
export const SYNC_CANCELLED_MESSAGE = 'STUDIO_SYNC_CANCELLED';

// The IPC message a host sends a CLI sync command to cancel it. Signals can't do this: on
// Windows, `child.kill()` terminates the process outright.
export const CANCEL_SYNC_MESSAGE = { topic: 'cancelSync' } as const;

export function isCancelSyncMessage( message: unknown ): boolean {
	return (
		typeof message === 'object' &&
		message !== null &&
		( message as { topic?: unknown } ).topic === CANCEL_SYNC_MESSAGE.topic
	);
}

export class SyncCancelledError extends Error {
	constructor() {
		super( SYNC_CANCELLED_MESSAGE );
		this.name = 'SyncCancelledError';
	}
}

export function isSyncCancelledError( error: unknown ): boolean {
	const message =
		error instanceof Error ? error.message : typeof error === 'string' ? error : String( error );
	// Electron prefixes IPC rejections ("Error invoking remote method …"), and the
	// `studio ui` server relays the message inside a JSON body, so match loosely.
	return message.includes( SYNC_CANCELLED_MESSAGE );
}

// The phases before the remote import starts. Like `CANCELLABLE_PULL_ACTIONS` below
// this is an allow-list, so the phases added after the import starts stay
// uncancellable by default.
const CANCELLABLE_PUSH_PHASES: PushPhase[] = [
	'creatingBackup',
	'startingSite',
	'generatingStaticSite',
	'stoppingSite',
	'uploading',
	'waitingForRemote',
];

/**
 * A push can be stopped until the remote import is initiated. After that the
 * live site is already being changed and stopping locally would not undo it.
 */
export function canCancelPush( phase: PushPhase | undefined ): boolean {
	// No phase reported yet: the export has not started.
	return phase === undefined || CANCELLABLE_PUSH_PHASES.includes( phase );
}

// Everything the CLI's `pull` reports before it writes to the local site. This is an allow-list
// rather than a deny-list: an action we don't recognise is treated as local work in progress.
const CANCELLABLE_PULL_ACTIONS: string[] = [
	// The Reprint pull.
	PullCommandLoggerAction.LOAD_SITES,
	PullCommandLoggerAction.LOAD_WPCOM_SITES,
	PullCommandLoggerAction.PREFLIGHT,
	// A first Reprint pull's download, into Reprint's own folder; a re-run resumes it. A re-pull's
	// download and the steps after it report `UPDATE_SITE` instead, as they change the site.
	PullCommandLoggerAction.DOWNLOAD_FILES,
	// Saving the "Before pull" checkpoint, which reads the site and writes only outside it.
	PullCommandLoggerAction.SAVE_CHECKPOINT,
	// The Jetpack Backup pull: its first local write is `stopSite`.
	SyncCommandLoggerAction.START_DAEMON,
	SyncCommandLoggerAction.FETCH_REMOTE_SITES,
	SyncCommandLoggerAction.INITIATE_BACKUP,
	SyncCommandLoggerAction.POLL_BACKUP,
	SyncCommandLoggerAction.DOWNLOAD,
];

/**
 * A pull can be stopped until it starts writing the local site. After that,
 * stopping would leave a half-pulled site behind, so cancelling is refused.
 */
export function canCancelPull( action: string | undefined ): boolean {
	// No progress reported yet: the CLI has not started doing anything local.
	return action === undefined || CANCELLABLE_PULL_ACTIONS.includes( action );
}

// The preview is still being built on WordPress.com until Studio saves it locally. Stopping then
// leaves the last published preview in place, so those steps stay cancellable.
const CANCELLABLE_PREVIEW_ACTIONS: string[] = [
	PreviewCommandLoggerAction.VALIDATE,
	PreviewCommandLoggerAction.ARCHIVE,
	PreviewCommandLoggerAction.UPLOAD,
	PreviewCommandLoggerAction.READY,
];

/**
 * A preview create or update can be stopped until Studio starts saving the
 * finished preview. After that the local record is being written.
 */
export function canCancelPreview( action: string | undefined ): boolean {
	return action === undefined || CANCELLABLE_PREVIEW_ACTIONS.includes( action );
}

// One preview create or update runs per local site, so cancel uses this key in
// place of a remote site id.
export const PREVIEW_SYNC_ID = 'preview';

/**
 * Whether stopping the CLI now cancels this sync. A push or pull past the
 * point where stopping is safe keeps running instead.
 */
export function canCancelSyncActivity( activity: SyncActivity | null | undefined ): boolean {
	if ( activity?.kind !== 'pending' ) {
		return false;
	}
	if ( activity.direction === 'push' ) {
		return canCancelPush( activity.phase );
	}
	if ( activity.direction === 'preview' ) {
		return canCancelPreview( activity.action );
	}
	return activity.direction === 'pull' && canCancelPull( activity.action );
}
