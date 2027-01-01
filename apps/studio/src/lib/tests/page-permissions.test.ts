import { type Session } from 'electron';
import { expect, it, vi } from 'vitest';
import { limitPagePermissions } from '../page-permissions';

const LOCAL = 'http://localhost:8881/wp-admin/';
const WEB = 'https://example.com/';

it.each( [
	[ 'notifications', LOCAL, false ],
	[ 'geolocation', LOCAL, false ],
	[ 'media', LOCAL, false ],
	[ 'midiSysex', LOCAL, false ],
	[ 'local-network-access', WEB, false ],
	[ 'a-permission-added-later', LOCAL, false ],
	[ 'clipboard-sanitized-write', WEB, true ],
	[ 'fullscreen', WEB, true ],
	[ 'clipboard-read', LOCAL, true ],
	[ 'clipboard-read', 'https://my-site.local/', true ],
	[ 'clipboard-read', WEB, false ],
	[ 'clipboard-read', 'https://localhost.example.com/', false ],
] )( 'answers %s from %s with %s, asked or checked', ( permission, page, allowed ) => {
	const session = {
		setPermissionRequestHandler: vi.fn(),
		setPermissionCheckHandler: vi.fn(),
	};
	limitPagePermissions( session as unknown as Session );
	const answer = vi.fn();
	session.setPermissionRequestHandler.mock.calls[ 0 ][ 0 ]( null, permission, answer, {
		requestingUrl: page,
	} );
	expect( answer ).toHaveBeenCalledExactlyOnceWith( allowed );
	expect( session.setPermissionCheckHandler.mock.calls[ 0 ][ 0 ]( null, permission, page ) ).toBe(
		allowed
	);
} );

it( 'opens another app from a web page only for an email or a call', () => {
	const session = { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() };
	limitPagePermissions( session as unknown as Session );
	const opens = ( externalURL: string, requestingUrl = WEB ) => {
		const answer = vi.fn();
		session.setPermissionRequestHandler.mock.calls[ 0 ][ 0 ]( null, 'openExternal', answer, {
			requestingUrl,
			externalURL,
		} );
		return answer.mock.calls[ 0 ][ 0 ];
	};
	const urls = [ 'mailto:me@example.com', 'tel:123', 'vscode://file/etc', 'wp-studio://auth' ];
	expect( urls.map( ( url ) => opens( url ) ) ).toEqual( [ true, true, false, false ] );
	expect( opens( 'vscode://file/site/functions.php', LOCAL ) ).toBe( true );
} );
