import { createStoredMap } from '@/lib/stored-map';

export interface ResizablePanelConfig {
	defaultWidth: number;
	minWidth: number;
	maxWidthRatio: number;
}

export const SIDEBAR_PANEL_STORAGE_KEY = 'studio-ui-sidebar-width';
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'studio-ui-sidebar-collapsed';
export const PANEL_CONTENT_WIDTH_STORAGE_KEY = 'studio-ui-preview-content-width';
export const LEGACY_PANEL_OPEN_STORAGE_KEY = 'studio-ui-preview-open';
export const LEGACY_PANEL_LAYOUT_STORAGE_KEY = 'studio-ui-running-preview-layout';
export const SITE_CHAT_HIDDEN_STORAGE_KEY = 'studio-ui-chat-hidden-by-site';
const LEGACY_SITE_PANEL_OPEN_STORAGE_KEY = 'studio-ui-preview-open-by-site';
const PANEL_CONTENT_WIDTH_SITE_PREFIX = `${ PANEL_CONTENT_WIDTH_STORAGE_KEY }:`;
// Panel widths, the live-site count and the collapsed sidebar, by storage key.
const layout = createStoredMap< unknown >();

interface PanelLayout {
	open: boolean;
	chatHidden: boolean;
}

export function getDefaultPanelLayout( running = true ): PanelLayout {
	return { open: running, chatHidden: false };
}

export const PANEL_CONTENT_DEFAULT_WIDTH = 380;
export const PANEL_MIN_WIDTH = 360;
export const PANEL_COLLAPSE_OVERSHOOT = 64;
const PANEL_MIN_CONTENT_WIDTH = 360;
export const PANEL_SPLIT_MIN_WIDTH = PANEL_MIN_WIDTH + PANEL_MIN_CONTENT_WIDTH;
const NARROW_WORKSPACE_MAX_WIDTH = 540;
export const NARROW_WORKSPACE_QUERY = `(max-width: ${ NARROW_WORKSPACE_MAX_WIDTH }px)`;

const SIDEBAR_MIN_WIDTH = 260;
export const SIDEBAR_PANEL_CONFIG: ResizablePanelConfig = {
	defaultWidth: SIDEBAR_MIN_WIDTH,
	minWidth: SIDEBAR_MIN_WIDTH,
	maxWidthRatio: 0.25,
};

// Beyond the minimum, yield less with each pixel of travel. Keep the raw
// pointer distance for the release threshold.
export function getPanelCollapseProgress( width: number, minWidth: number ): number {
	const overshoot = Math.max( 0, minWidth - width );
	return minWidth > 0 ? overshoot / ( minWidth + overshoot ) : 0;
}

export function getResizablePanelMaxWidth(
	viewportWidth: number,
	{ minWidth, maxWidthRatio }: ResizablePanelConfig
): number {
	return Math.max( minWidth, Math.floor( viewportWidth * maxWidthRatio ) );
}

export function clampResizablePanelWidth(
	width: number,
	config: ResizablePanelConfig,
	viewportWidth: number
): number {
	const maxWidth = getResizablePanelMaxWidth( viewportWidth, config );
	return Math.min( maxWidth, Math.max( config.minWidth, Math.round( width ) ) );
}

export function getViewportWidth(): number {
	return window.innerWidth;
}

export function getStoredResizablePanelWidth(
	storageKey: string,
	config: ResizablePanelConfig,
	viewportWidth = Number.POSITIVE_INFINITY
): number {
	const storedWidth = layout.get( storageKey );
	return clampResizablePanelWidth(
		typeof storedWidth === 'number' && Number.isFinite( storedWidth )
			? storedWidth
			: config.defaultWidth,
		config,
		viewportWidth
	);
}

export function storeResizablePanelWidth( storageKey: string, width: number ): void {
	layout.set( storageKey, width );
}

export const LIVE_SITE_PAGE_SIZE = 10;
const LIVE_SITE_COUNT_KEY = 'studio-ui-live-site-count';

export function readLiveSiteCount() {
	const count = Number( layout.get( LIVE_SITE_COUNT_KEY ) );
	return Number.isSafeInteger( count ) && count >= LIVE_SITE_PAGE_SIZE
		? count
		: LIVE_SITE_PAGE_SIZE;
}

export function storeLiveSiteCount( count: number ) {
	layout.set( LIVE_SITE_COUNT_KEY, count );
}

const PANEL_WIDTH_STORAGE_KEYS = [ SIDEBAR_PANEL_STORAGE_KEY, PANEL_CONTENT_WIDTH_STORAGE_KEY ];
const LEGACY_PANEL_LAYOUT_STORAGE_KEYS = [
	SITE_CHAT_HIDDEN_STORAGE_KEY,
	LEGACY_SITE_PANEL_OPEN_STORAGE_KEY,
	LEGACY_PANEL_OPEN_STORAGE_KEY,
	LEGACY_PANEL_LAYOUT_STORAGE_KEY,
];
export const CHAT_WIDTH_RESET_EVENT = 'studio-chat-width-reset';
export const PANEL_WIDTHS_RESET_EVENT = 'studio-panel-widths-reset';

function getPanelWidthStorageKeys(): string[] {
	return [
		...PANEL_WIDTH_STORAGE_KEYS,
		...layout.keys().filter( ( key ) => key.startsWith( PANEL_CONTENT_WIDTH_SITE_PREFIX ) ),
	];
}

export function hasCustomPanelLayout(): boolean {
	return (
		readLiveSiteCount() > LIVE_SITE_PAGE_SIZE ||
		getPanelWidthStorageKeys().some( ( key ) => layout.get( key ) !== undefined ) ||
		layout.get( SIDEBAR_COLLAPSED_STORAGE_KEY ) === true
	);
}

// Restores panel widths and visibility; mounted panels listen for the event.
export function resetPanelLayout(): void {
	[
		...getPanelWidthStorageKeys(),
		...LEGACY_PANEL_LAYOUT_STORAGE_KEYS,
		LIVE_SITE_COUNT_KEY,
		SIDEBAR_COLLAPSED_STORAGE_KEY,
	].forEach( ( key ) => layout.delete( key ) );
	window.dispatchEvent( new Event( PANEL_WIDTHS_RESET_EVENT ) );
}

interface PanelSplitLayout {
	contentWidth: number;
	panelWidth: number;
	panelMinWidth: number;
	panelMaxWidth: number;
}

// The single source of truth for the panel split clamp. Given the measured
// frame width and the user's preferred content width, returns the content
// width clamped so the content column keeps PANEL_MIN_CONTENT_WIDTH and
// the panel keeps PANEL_MIN_WIDTH, plus the derived panel track and
// the bounds the resize handle reports. At mobile widths, chat fills the frame.
// Other frames too narrow for both floors split proportionally without resizing.
// CSS just consumes the
// content width; it does not re-clamp.
export function getPanelSplitLayout(
	containerWidth: number,
	preferredContentWidth: number
): PanelSplitLayout {
	const width = Math.max( 0, Math.round( containerWidth ) );
	if ( width <= NARROW_WORKSPACE_MAX_WIDTH ) {
		return {
			contentWidth: width,
			panelWidth: 0,
			panelMinWidth: 0,
			panelMaxWidth: 0,
		};
	}
	if ( width < PANEL_SPLIT_MIN_WIDTH ) {
		const contentWidth = Math.round( ( width * PANEL_MIN_CONTENT_WIDTH ) / PANEL_SPLIT_MIN_WIDTH );
		const panelWidth = width - contentWidth;
		return {
			contentWidth,
			panelWidth,
			panelMinWidth: panelWidth,
			panelMaxWidth: panelWidth,
		};
	}
	const panelMinWidth = Math.min( PANEL_MIN_WIDTH, width );
	const panelMaxWidth = Math.max( panelMinWidth, width - PANEL_MIN_CONTENT_WIDTH );
	const contentWidth = Math.min(
		width - panelMinWidth,
		Math.max( width - panelMaxWidth, Math.round( preferredContentWidth ) )
	);

	return {
		contentWidth,
		panelWidth: Math.max( 0, width - contentWidth ),
		panelMinWidth,
		panelMaxWidth,
	};
}

export function getInitialPanelContentWidth(): number | null {
	const width = layout.get( PANEL_CONTENT_WIDTH_STORAGE_KEY );
	return typeof width === 'number' && Number.isFinite( width ) && width > 0
		? Math.round( width )
		: null;
}
