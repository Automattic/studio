/**
 * Preference values shared by every Studio front end. They all read the same
 * config file, so the accepted values and their defaults are stated once here.
 */

export const SUPPORTED_COLOR_SCHEMES = [ 'system', 'light', 'dark' ] as const;
export type ColorScheme = ( typeof SUPPORTED_COLOR_SCHEMES )[ number ];

export const DEFAULT_COLOR_SCHEME: ColorScheme = 'system';

export const DEFAULT_HIDE_FRONTEND_ADMIN_BAR = false;

export const PREVIEW_TOOLBAR_ACTIONS = [
	'annotate',
	'admin-bar',
	'device-toolbar',
	'screenshot',
	'developer-tools',
] as const;
export type PreviewToolbarAction = ( typeof PREVIEW_TOOLBAR_ACTIONS )[ number ];
export const DEFAULT_PREVIEW_TOOLBAR: readonly PreviewToolbarAction[] = [ 'annotate' ];

export const QUIT_SITES_BEHAVIORS = [ 'stop', 'stop-and-auto-start', 'leave-running' ] as const;
export type QuitSitesBehavior = ( typeof QUIT_SITES_BEHAVIORS )[ number ];

export const DEFAULT_ACCENT_COLOR = '#3858e9';
export const DEFAULT_TINT_INTENSITY = 0;
export const DEFAULT_CONTRAST = 0;

export interface ColorTint {
	// A `#rrggbb` hex color.
	accentColor: string;
	// Percentages, 0–100.
	tintIntensity: number;
	contrast: number;
}

export function getColorTint( config: {
	accentColor?: unknown;
	tintIntensity?: unknown;
	contrast?: unknown;
} ): ColorTint {
	const percent = ( value: unknown, fallback: number ) =>
		typeof value === 'number' && value >= 0 && value <= 100 ? value : fallback;
	return {
		accentColor:
			typeof config.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test( config.accentColor )
				? config.accentColor.toLowerCase()
				: DEFAULT_ACCENT_COLOR,
		tintIntensity: percent( config.tintIntensity, DEFAULT_TINT_INTENSITY ),
		contrast: percent( config.contrast, DEFAULT_CONTRAST ),
	};
}

export const DEFAULT_COLOR_TINT: ColorTint = {
	accentColor: DEFAULT_ACCENT_COLOR,
	tintIntensity: DEFAULT_TINT_INTENSITY,
	contrast: DEFAULT_CONTRAST,
};

export function isDefaultColorTint( tint: ColorTint ): boolean {
	return (
		tint.accentColor === DEFAULT_ACCENT_COLOR &&
		tint.tintIntensity === DEFAULT_TINT_INTENSITY &&
		tint.contrast === DEFAULT_CONTRAST
	);
}

/**
 * The interface preferences and their defaults: what Settings ▸ Reset interface
 * restores. `null` is a preference left unset ("Ask every time" on quit).
 */
export const INTERFACE_PREFERENCE_DEFAULTS = {
	colorScheme: DEFAULT_COLOR_SCHEME,
	quitSitesBehavior: null,
	autoStartSiteOnChat: false,
	openChatOnSiteStart: true,
	hideFrontendAdminBar: DEFAULT_HIDE_FRONTEND_ADMIN_BAR,
	previewToolbar: Array.from( DEFAULT_PREVIEW_TOOLBAR ),
	batchAnnotations: true,
	showRecentChats: true,
	autoCollapseSites: true,
	sidebarPinnedSort: 'type',
	sidebarSiteSort: 'manual',
	sidebarChatSort: 'updated',
	accentColor: DEFAULT_ACCENT_COLOR,
	tintIntensity: DEFAULT_TINT_INTENSITY,
	contrast: DEFAULT_CONTRAST,
} as const;

export const SIDEBAR_PINNED_SORTS = [ 'type', 'manual' ] as const;
export type SidebarPinnedSort = ( typeof SIDEBAR_PINNED_SORTS )[ number ];
export const LIVE_SITE_SORTS = [ 'name', 'domain', 'created', 'status', 'manual' ] as const;
export type LiveSiteSort = ( typeof LIVE_SITE_SORTS )[ number ];
export const SIDEBAR_SITE_SORTS = [
	'status',
	'manual',
	'name',
	'domain',
	'created',
	'type',
] as const;
export type SidebarSiteSort = ( typeof SIDEBAR_SITE_SORTS )[ number ];
export const SIDEBAR_CHAT_SORTS = [ 'updated', 'manual' ] as const;
// Which sites the sidebar lists: the local ones, or the remote ones a chat works on directly.
export const SIDEBAR_MODES = [ 'local', 'live' ] as const;
export type SidebarMode = ( typeof SIDEBAR_MODES )[ number ];
export type SidebarChatSort = ( typeof SIDEBAR_CHAT_SORTS )[ number ];

export function getDefaultSidebarChatSort(
	order: Record< string, string[] | undefined >
): SidebarChatSort {
	return Object.values( order ).some( ( ids ) => ids && ids.length > 0 ) ? 'manual' : 'updated';
}
