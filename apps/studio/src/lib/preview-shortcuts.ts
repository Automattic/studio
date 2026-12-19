import type { WebContents } from 'electron';

function hasPrimaryModifier(
	input: Pick< Electron.Input, 'meta' | 'control' >,
	platform: NodeJS.Platform
) {
	return platform === 'darwin' ? input.meta && ! input.control : input.control && ! input.meta;
}

// ⌘F / Ctrl+F belongs to find-in-page while the preview guest has focus.
export function isPreviewFindShortcut(
	input: Electron.Input,
	platform: NodeJS.Platform = process.platform
) {
	return (
		input.type === 'keyDown' &&
		( /^[a-z]$/i.test( input.key ) ? input.key.toLowerCase() === 'f' : input.code === 'KeyF' ) &&
		! input.isAutoRepeat &&
		! input.isComposing &&
		! input.alt &&
		! input.shift &&
		hasPrimaryModifier( input, platform )
	);
}

// Hand app shortcuts back to the window when the preview page has focus.
export function forwardPreviewShortcut(
	guest: WebContents,
	input: Electron.Input,
	platform: NodeJS.Platform = process.platform
) {
	const primary = hasPrimaryModifier( input, platform );
	const host = guest.hostWebContents;
	const annotation = input.code === 'Period' && input.shift;
	if (
		input.type !== 'keyDown' ||
		( ! [ 'KeyK', 'KeyT' ].includes( input.code ) && ! annotation ) ||
		input.isAutoRepeat ||
		input.isComposing ||
		input.alt ||
		( input.shift && ! annotation ) ||
		! primary ||
		! host ||
		host.isDestroyed()
	) {
		return false;
	}
	if ( input.code === 'KeyK' ) {
		const pathname = URL.parse( guest.getURL() )?.pathname ?? '';
		if ( /(?:^|\/)wp-admin(?:\/|$)/.test( pathname ) ) {
			return false;
		}
	}

	host.focus();
	host.sendInputEvent( {
		type: 'keyDown',
		keyCode: annotation ? '.' : input.code.slice( 3 ),

		modifiers: [
			platform === 'darwin' ? 'meta' : 'control',
			...( annotation ? [ 'shift' as const ] : [] ),
		],
	} );
	return true;
}
