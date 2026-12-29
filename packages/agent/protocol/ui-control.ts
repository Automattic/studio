// What the agent asks the Studio app that shows its chat to do, and what the app answers. The
// app runs each action with the same code as the control a person would press.

export const UI_TAB_KINDS = [ 'frontend', 'admin', 'database', 'email', 'design' ] as const;
export type UiTabKind = ( typeof UI_TAB_KINDS )[ number ];

export const UI_BROWSER_COMMANDS = [ 'back', 'forward', 'reload' ] as const;
type UiBrowserCommand = ( typeof UI_BROWSER_COMMANDS )[ number ];

export const UI_PANEL_STATES = [ 'open', 'closed', 'fullscreen' ] as const;
type UiPanelState = ( typeof UI_PANEL_STATES )[ number ];

export const UI_OPEN_IN_DESTINATIONS = [ 'terminal', 'editor', 'folder', 'browser' ] as const;
type UiOpenInDestination = ( typeof UI_OPEN_IN_DESTINATIONS )[ number ];

type UiNavigationTarget =
	| { to: 'site'; siteId: string }
	| { to: 'chat'; sessionId: string }
	| { to: 'new-chat'; siteId?: string }
	| { to: 'settings'; section?: string; siteId?: string; focus?: string }
	| { to: 'add-site' }
	| { to: 'close-dialogs' };

// `siteId` defaults to the site on screen.
export type UiControlAction =
	| { type: 'state.get' }
	| { type: 'tabs.open'; siteId?: string; kind?: UiTabKind; path?: string; background?: boolean }
	| { type: 'tabs.close'; siteId?: string; tabIds?: string[]; all?: boolean }
	| { type: 'tabs.focus'; siteId?: string; tabId: string }
	| { type: 'tabs.navigate'; siteId?: string; tabId?: string; path: string }
	| { type: 'tabs.browser'; command: UiBrowserCommand }
	| { type: 'layout.set'; panel: UiPanelState }
	| ( { type: 'navigate' } & UiNavigationTarget )
	| { type: 'chats.list'; siteId?: string; archived?: boolean }
	| {
			type: 'chats.update';
			sessionId: string;
			patch: { archived?: boolean; title?: string; unread?: boolean };
	  }
	| { type: 'site.open-in'; siteId?: string; destination: UiOpenInDestination };

export interface UiTabState {
	id: string;
	kind: UiTabKind | 'blank';
	path: string | null;
	title: string | null;
	selected: boolean;
}

export interface UiState {
	// The site and chat on screen.
	siteId: string | null;
	siteName: string | null;
	sessionId: string | null;
	panel: UiPanelState;
	tabs: UiTabState[];
	// The settings section that is open, if the settings dialog is.
	settings: string | null;
}

export interface UiChatState {
	id: string;
	title: string;
	siteId: string | null;
	archived: boolean;
	unread: boolean;
	running: boolean;
	updatedAt: string | null;
}

export type UiControlResult = { ok: true; data?: unknown } | { ok: false; error: string };

export function isUiControlResult( value: unknown ): value is UiControlResult {
	if ( ! value || typeof value !== 'object' ) return false;
	const result = value as { ok?: unknown; error?: unknown };
	return result.ok === true || ( result.ok === false && typeof result.error === 'string' );
}
