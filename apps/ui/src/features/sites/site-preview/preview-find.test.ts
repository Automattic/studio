import { describe, expect, it, vi } from 'vitest';
import { startPreviewFind, stopPreviewFind } from './preview-find';
import type { WebviewTag } from './preview-surface/webview';

function createWebview() {
	return {
		findInPage: vi.fn( () => 7 ),
		stopFindInPage: vi.fn(),
	} as unknown as WebviewTag;
}

describe( 'preview find', () => {
	it( 'starts a new find session and steps through later matches', () => {
		const webview = createWebview();
		expect( startPreviewFind( webview, 'Hello' ) ).toBe( 7 );
		expect( webview.findInPage ).toHaveBeenCalledWith( 'Hello', {
			forward: true,
			findNext: true,
			matchCase: false,
		} );
		startPreviewFind( webview, 'Hello', { findNext: false, forward: false } );
		expect( webview.findInPage ).toHaveBeenLastCalledWith( 'Hello', {
			forward: false,
			findNext: false,
			matchCase: false,
		} );
	} );

	it( 'clears the selection when the query is empty or find closes', () => {
		const webview = createWebview();
		expect( startPreviewFind( webview, '' ) ).toBe( 0 );
		expect( webview.findInPage ).not.toHaveBeenCalled();
		expect( webview.stopFindInPage ).toHaveBeenCalledWith( 'clearSelection' );
		stopPreviewFind( webview );
		expect( webview.stopFindInPage ).toHaveBeenCalledTimes( 2 );
	} );
} );
