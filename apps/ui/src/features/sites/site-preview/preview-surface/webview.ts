import type { BrowserHistoryEntry } from '@/features/sites/site-preview/browser-state';

// Electron's `<webview>` is a custom element with non-standard methods. Type
// just the surface we use so this file compiles without an `electron` dep.
export interface WebviewTag extends HTMLElement {
	loadURL( url: string ): Promise< void >;
	executeJavaScript( code: string, userGesture?: boolean ): Promise< unknown >;
	canGoBack?(): boolean;
	canGoForward?(): boolean;
	getWebContentsId?(): number;
	goBack?(): void;
	goForward?(): void;
	reload?(): void;
	stop?(): void;
	isLoading?(): boolean;
	findInPage?(
		text: string,
		options?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }
	): number;
	stopFindInPage?( action: 'clearSelection' | 'keepSelection' | 'activateSelection' ): void;
	capturePage( rect?: { x: number; y: number; width: number; height: number } ): Promise< {
		isEmpty(): boolean;
		resize( options: { width: number } ): { toDataURL(): string };
		toDataURL(): string;
	} >;
}

export interface WebviewConsoleEvent extends Event {
	level: number;
	message: string;
}

export interface WebviewPageTitleUpdatedEvent extends Event {
	title?: string;
}

export interface WebviewFailLoadEvent extends Event {
	errorCode: number;
	isMainFrame: boolean;
}

export interface WebviewStartNavigationEvent extends Event {
	isMainFrame: boolean;
	isInPlace: boolean;
}

export interface WebviewFoundInPageEvent extends Event {
	result: {
		requestId: number;
		activeMatchOrdinal: number;
		matches: number;
		finalUpdate: boolean;
	};
}

// Chromium's ERR_ABORTED: a load replaced by another one, not a failure.
export const ERR_ABORTED = -3;

// The session the preview's webviews share, signed in to the sites they show.
export const PREVIEW_PARTITION = 'persist:site-preview';

// Best-effort UA sniff: webview is only meaningful inside Electron. Outside
// (e.g. running apps/ui standalone in a regular browser) the tag is inert, so
// we render a plain iframe instead and skip the inspector.
export const isElectron = (): boolean => {
	if ( typeof navigator === 'undefined' ) return false;
	return /\bElectron\//.test( navigator.userAgent );
};

export type PreviewColorScheme = 'system' | 'light' | 'dark';

type PreviewAction =
	| { guestId: number; action: 'open-link' | 'attach-image'; url: string }
	| { guestId: number; action: 'annotate'; x: number; y: number };

interface PreviewWindow extends Window {
	ipcListener?: {
		subscribe: {
			(
				channel: 'preview-action',
				listener: ( event: unknown, request: PreviewAction ) => void
			): () => void;
			(
				channel: 'preview-find',
				listener: ( event: unknown, request: { guestId: number } ) => void
			): () => void;
		};
	};
	ipcApi?: {
		setWebviewAnnotationEnabled?: (
			id: number,
			enabled: boolean,
			allowImageAttachment: boolean
		) => Promise< void >;
		openWebviewDevTools?: ( webContentsId: number ) => Promise< void >;
		setWebviewColorScheme?: (
			webContentsId: number,
			colorScheme: PreviewColorScheme
		) => Promise< void >;
		clearWebviewBrowsingData?: ( webContentsId: number ) => Promise< void >;
		clearWebviewCache?: ( webContentsId: number ) => Promise< void >;
		getWebviewNavigationHistory?: ( webContentsId: number ) => Promise< {
			activeIndex: number;
			entries: BrowserHistoryEntry[];
		} >;
		goToWebviewNavigationHistoryEntry?: ( webContentsId: number, index: number ) => Promise< void >;
	};
}

export function getPreviewIpc() {
	return ( window as PreviewWindow ).ipcApi;
}

export function subscribePreviewAction(
	listener: ( event: unknown, request: PreviewAction ) => void
) {
	return ( window as PreviewWindow ).ipcListener?.subscribe( 'preview-action', listener );
}

export function subscribePreviewFind(
	listener: ( event: unknown, request: { guestId: number } ) => void
) {
	return ( window as PreviewWindow ).ipcListener?.subscribe( 'preview-find', listener );
}

export function getActivePreviewWebview( root: ParentNode | null ): WebviewTag | null {
	if ( ! root ) return null;
	return (
		[ ...root.querySelectorAll< WebviewTag >( 'webview' ) ].find(
			( element ) => ! element.closest( '[inert]' )
		) ?? null
	);
}

export function getWebviewContentsId( webview: WebviewTag ): number {
	const webContentsId = webview.getWebContentsId?.();
	if ( ! webContentsId ) {
		throw new Error( 'Preview webview is not ready.' );
	}
	return webContentsId;
}

// Reloading always drops the HTTP cache: it keeps edited CSS/JS from being
// served stale, and it's the only way to shake a cached 301 (Chrome keeps those
// through every reload variant). When such a redirect has already moved the
// webview onto another origin, reload() would reload *that*, so navigate.
export async function reloadPreview(
	webview: WebviewTag,
	intendedUrl: string,
	currentUrl: string
): Promise< void > {
	// Chromium ignores a reload while a load is still pending.
	webview.stop?.();
	const ipcApi = getPreviewIpc();
	try {
		await ipcApi?.clearWebviewCache?.( getWebviewContentsId( webview ) );
	} catch {
		// No IPC bridge, or the webview isn't ready.
	}
	if ( isOffOriginRedirect( currentUrl, intendedUrl ) ) {
		await webview.loadURL( intendedUrl ).catch( () => undefined );
		return;
	}
	webview.reload?.();
}

export function isOffOriginRedirect( settledUrl: string, intendedUrl: string ): boolean {
	try {
		return new URL( settledUrl ).origin !== new URL( intendedUrl ).origin;
	} catch {
		return false;
	}
}

export function safeWebviewBoolean(
	webview: WebviewTag | null,
	method: 'canGoBack' | 'canGoForward'
) {
	try {
		return typeof webview?.[ method ] === 'function' ? Boolean( webview[ method ]() ) : false;
	} catch {
		return false;
	}
}

export function safeWebviewIsLoading( webview: WebviewTag | null, fallback: boolean ) {
	try {
		return typeof webview?.isLoading === 'function' ? webview.isLoading() : fallback;
	} catch {
		return fallback;
	}
}
