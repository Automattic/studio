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
	return (
		webview.findInPage?.( text, {
			forward: options.forward ?? true,
			findNext: options.findNext ?? true,
			matchCase: false,
		} ) ?? 0
	);
}

export function stopPreviewFind( webview: WebviewTag | null ) {
	webview?.stopFindInPage?.( 'clearSelection' );
}
