import { DESIGN_INSPECTOR_SCRIPT } from '@studio/agent/protocol/inspector/page-script';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

// jsdom does not load external scripts or install our DOM shims in child windows.
export async function loadDesignFrame() {
	const frame = await screen.findByTitle< HTMLIFrameElement >( 'Design System' );
	const win = frame.contentWindow as Window & typeof globalThis;
	const script = await waitFor( () => {
		const script = frame.contentDocument?.querySelector( 'script' );
		if ( ! script ) throw new Error( 'Waiting for the design inspector' );
		return script;
	} );
	Object.assign( win, { ResizeObserver, matchMedia, CSS: { escape: CSS.escape } } );
	act( () => {
		win.eval( DESIGN_INSPECTOR_SCRIPT );
		fireEvent.load( script );
	} );
	return within( frame.contentDocument!.body );
}
