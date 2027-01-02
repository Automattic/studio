// What the agent asks the Studio app that shows its chat to do, and what the app answers. The
// app runs each action with the same code as the control a person would press. No action takes
// the user out of the chat on screen: none goes to another site or chat, or hides the chat.

export const UI_TAB_KINDS = [
	'frontend',
	'admin',
	'staff',
	'database',
	'email',
	'design',
] as const;
export type UiTabKind = ( typeof UI_TAB_KINDS )[ number ];
// A shell in the site's folder, in a tab of its own. Only an app that has terminals opens one.
export const UI_TERMINAL_TAB_KIND = 'terminal';
type UiOpenTabKind = UiTabKind | typeof UI_TERMINAL_TAB_KIND;

export const UI_BROWSER_COMMANDS = [ 'back', 'forward', 'reload' ] as const;
type UiBrowserCommand = ( typeof UI_BROWSER_COMMANDS )[ number ];

// The user can make the panel fill the window, which hides the chat. The agent can't.
type UiPanelState = 'open' | 'closed' | 'fullscreen';
export const UI_PANEL_TARGETS = [ 'open', 'closed' ] as const;

export const UI_OPEN_IN_DESTINATIONS = [ 'terminal', 'editor', 'folder', 'browser' ] as const;
type UiOpenInDestination = ( typeof UI_OPEN_IN_DESTINATIONS )[ number ];

// The tabs are those of the site on screen. Elsewhere, `siteId` defaults to that site.
export type UiControlAction =
	| { type: 'state.get' }
	| { type: 'tabs.open'; kind?: UiOpenTabKind; path?: string; background?: boolean }
	| { type: 'tabs.close'; tabIds?: string[]; all?: boolean }
	| { type: 'tabs.focus'; tabId: string }
	| { type: 'tabs.navigate'; tabId?: string; path: string }
	// An empty name gives the tab its page's title back.
	| { type: 'tabs.rename'; tabId?: string; name: string }
	| { type: 'tabs.browser'; command: UiBrowserCommand }
	| { type: 'layout.set'; panel: ( typeof UI_PANEL_TARGETS )[ number ] }
	| { type: 'sidebar.set-open'; open: boolean }
	| { type: 'sidebar.collapse-sites' }
	| { type: 'site.pin'; siteId?: string; pinned: boolean }
	// Dialogs open over the chat.
	| { type: 'dialogs.open'; dialog: 'settings'; section?: string; siteId?: string; focus?: string }
	| { type: 'dialogs.open'; dialog: 'add-site' }
	| { type: 'dialogs.close' }
	| { type: 'chats.list'; siteId?: string; archived?: boolean }
	| {
			type: 'chats.update';
			sessionId: string;
			patch: { archived?: boolean; title?: string; unread?: boolean; pinned?: boolean };
	  }
	| { type: 'site.open-in'; siteId?: string; destination: UiOpenInDestination };

export interface UiTabState {
	id: string;
	kind: UiOpenTabKind | 'blank';
	path: string | null;
	title: string | null;
	selected: boolean;
	// A terminal tab's terminal, by the id the terminal tools take.
	terminalId?: string;
}

export interface UiState {
	// The site and chat on screen.
	siteId: string | null;
	siteName: string | null;
	sessionId: string | null;
	panel: UiPanelState;
	sidebar: 'open' | 'closed';
	tabs: UiTabState[];
	// The settings section that is open, if the settings dialog is.
	settings: string | null;
}

export interface UiChatState {
	id: string;
	title: string;
	siteId: string | null;
	archived: boolean;
	pinned: boolean;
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
