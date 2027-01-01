import { type Session } from 'electron';

// What a web page can do in Studio's browser without asking, as in other browsers.
const ALLOWED = [ 'clipboard-sanitized-write', 'fullscreen', 'mediaKeySystem', 'pointerLock' ];

// A site on this computer, which can also read the clipboard, as the editor's "Paste styles" does, and
// open other apps, as a plugin's link to a file in the code editor does.
function isLocalSite( url: string | undefined ): boolean {
	if ( ! url || ! URL.canParse( url ) ) {
		return false;
	}
	const { hostname } = new URL( url );
	return (
		[ 'localhost', '127.0.0.1', '[::1]' ].includes( hostname ) || hostname.endsWith( '.local' )
	);
}

function isAllowed( permission: string, page: string | undefined, externalUrl?: string ): boolean {
	switch ( permission ) {
		case 'clipboard-read':
			return isLocalSite( page );
		case 'openExternal':
			return isLocalSite( page ) || /^(?:mailto|tel):/i.test( externalUrl ?? '' );
		default:
			return ALLOWED.includes( permission );
	}
}

/**
 * Limits what the pages in a session can use. Electron grants everything by default, camera and
 * location included, and Studio has no prompt to ask the user with.
 */
export function limitPagePermissions( session: Session ): void {
	session.setPermissionRequestHandler( ( _contents, permission, callback, details ) =>
		callback(
			isAllowed(
				permission,
				details.requestingUrl,
				'externalURL' in details ? details.externalURL : undefined
			)
		)
	);
	session.setPermissionCheckHandler( ( _contents, permission, origin ) =>
		isAllowed( permission, origin )
	);
}
