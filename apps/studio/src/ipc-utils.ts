import { BrowserWindow } from 'electron';
import { SiteEvent, SnapshotEvent } from '@studio/common/lib/cli-events';
import { getExistingMainWindow } from 'src/main-window';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { Blueprint } from '@studio/blueprints';
import type { StoredAuthToken } from '@studio/common/lib/auth-token';
import type { SyncEvent } from '@studio/common/lib/sync/activity';
import type { TerminalEvent } from '@studio/common/lib/terminal/types';
import type { WorkspaceLayout } from '@studio/common/types/workspace-layout';

interface AddSitePayload {
	backup?: { path: string; name: string };
	// The SSH form's values: `host` is `user@server` or `user@server:port`.
	ssh?: { host: string; path?: string; wpUser?: string };
}

export interface IpcEvents {
	'add-site': [ AddSitePayload | void ];
	'new-chat': [ void ];
	'open-folder': [ void ];
	'open-site': [ { siteId: string } ];
	'open-site-conversation': [ { siteId: string; conversationId: string } ];
	'preview-action': [
		| { guestId: number; action: 'open-link' | 'attach-image'; url: string }
		| { guestId: number; action: 'annotate'; x: number; y: number },
	];
	'preview-find': [ { guestId: number } ];
	'pull-site': [ { remoteSiteId: number } ];
	// `source` is what the site is created from, when it isn't the Blueprint itself.
	'add-site-with-blueprint': [ { blueprint: Blueprint; source?: string } ];
	'ai-credits-purchased': [ void ];
	'auth-updated': [ { token: StoredAuthToken } | { token: null } ];
	'site-event': [ SiteEvent ];
	'snapshot-event': [ SnapshotEvent ];
	'sync-activity': [ SyncEvent ];
	'show-whats-new': [ void ];
	'replay-tour': [ void ];
	'sync-connect-site': [
		{
			remoteSiteId: number;
			studioSiteId: string;
			autoOpenPush?: boolean;
		},
	];
	'toggle-sidebar': [ void ];
	'toggle-panel': [ void ];
	'set-workspace-layout': [ WorkspaceLayout ];
	'user-settings': [ { settingId?: string } ];
	'window-fullscreen-change': [ boolean ];
	'ai-agent-event': [ AgentRunEvent ];
	'terminal-event': [ TerminalEvent ];
	'app-update-status': [ AppUpdateStatus ];
	'app-update-not-available': [ { currentVersion: string } ];
}

/**
 * Updater lifecycle as the renderer sees it. `currentVersion` is null where there is no
 * desktop app to report on (the browser UI's connectors), and `newVersion` is null until
 * the feed lookup resolves — Electron's autoUpdater only names the version on download.
 */
export type AppUpdateStatus = (
	| { state: 'idle' | 'checking'; currentVersion: string | null }
	// Found, but the download waits for a click because the network saves data.
	| { state: 'available'; currentVersion: string | null; newVersion: string | null }
	| { state: 'downloading'; currentVersion: string | null; newVersion: string | null }
	| { state: 'ready'; currentVersion: string | null; newVersion: string | null }
	| {
			state: 'error';
			currentVersion: string | null;
			reason: 'read-only-volume' | 'generic';
			detail?: string;
	  }
) & {
	// Set when the user asked for this check, so the renderer can re-show a dismissed card.
	requested?: boolean;
};

let isAppQuitting = false;

export function markAppQuitting() {
	isAppQuitting = true;
}

export async function sendIpcEventToRenderer< T extends keyof IpcEvents >(
	channel: T,
	...args: IpcEvents[ T ]
): Promise< void > {
	if ( isAppQuitting ) {
		return;
	}
	const window = getExistingMainWindow();
	if ( window && ! window.isDestroyed() && ! window.webContents.isDestroyed() ) {
		window.webContents.send( channel, ...args );
	}
}

export function sendIpcEventToRendererWithWindow< T extends keyof IpcEvents >(
	window: BrowserWindow | null,
	channel: T,
	...args: IpcEvents[ T ]
): void {
	if ( window && ! window.isDestroyed() && ! window.webContents.isDestroyed() ) {
		window.webContents.send( channel, ...args );
	}
}
