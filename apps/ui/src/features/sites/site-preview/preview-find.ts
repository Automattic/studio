import type { WebviewTag } from './preview-surface/webview';

export interface PreviewFindOptions {
	forward?: boolean;
	// Electron starts a new find session when this is true.
	findNext?: boolean;
}

export function startPreviewFind(
	webview: WebviewTag,
	text: string,
	options: PreviewFindOptions = {}
) {
	if ( ! text ) {
		stopPreviewFind( webview );
		return 0;
	}
	try {
		return (
			webview.findInPage?.( text, {
				forward: options.forward ?? true,
				findNext: options.findNext ?? true,
				matchCase: false,
			} ) ?? 0
		);
	} catch {
		// Electron rejects calls before dom-ready. The load listener retries the search.
		return 0;
	}
}

export function stopPreviewFind( webview: WebviewTag | null ) {
	try {
		webview?.stopFindInPage?.( 'clearSelection' );
	} catch {
		// A webview can already be detached during cleanup.
	}
}
