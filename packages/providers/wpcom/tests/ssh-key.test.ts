import { existsSync, readFileSync, statSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wpcomClient } from '../api';
import { openSiteSsh } from '../ssh-key';

vi.mock( '../api' );

const added = {
	name: 'studio',
	sha256: 'SHA256:tPuQj3rwEXYVZeQoNjomBscbtwOkUjIYX2iV9uy6lK0',
	ssh_user: 'live.wordpress.com-studio',
	host: 'ssh.wp.com',
	port: 22,
};

// A fake REST client that records every request, and refuses the site's first keys with these
// error codes.
function fakeClient( ...refusals: string[] ) {
	const calls: unknown[][] = [];
	const req = {
		post: vi.fn( async ( ...args: unknown[] ) => {
			calls.push( [ 'POST', ...args ] );
			const refusal = ( args[ 0 ] as { path: string } ).path.endsWith( '/ssh-key' )
				? refusals.shift()
				: undefined;
			if ( refusal ) {
				throw Object.assign( new Error( '400 status code' ), { error: refusal } );
			}
			return added;
		} ),
	};
	vi.mocked( wpcomClient ).mockReturnValue( { req } as never );
	return calls;
}

beforeEach( () => {
	vi.resetAllMocks();
} );

describe( 'openSiteSsh', () => {
	it( 'turns SSH on when the site refuses a key because it is off, then adds the key again', async () => {
		const calls = fakeClient( 'ssh_access_disabled' );

		await using connection = ( await openSiteSsh( 'token', 42 ) )!;

		expect( calls ).toEqual( [
			[
				'POST',
				{ path: '/sites/42/studio-app/ssh-key', apiNamespace: 'wpcom/v2' },
				{
					key: expect.stringMatching( /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI/ ),
					label: expect.any( String ),
				},
			],
			[
				'POST',
				{ path: '/sites/42/hosting/ssh-access', apiNamespace: 'wpcom/v2' },
				{ setting: 'ssh' },
			],
			[
				'POST',
				{ path: '/sites/42/studio-app/ssh-key', apiNamespace: 'wpcom/v2' },
				{
					key: expect.stringMatching( /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI/ ),
					label: expect.any( String ),
				},
			],
		] );
		expect( readFileSync( connection.identity!.key, 'utf8' ) ).toMatch(
			/^-----BEGIN OPENSSH PRIVATE KEY-----\n/
		);
		expect( connection ).toMatchObject( {
			destination: 'live.wordpress.com-studio@ssh.wp.com',
			path: '/srv/htdocs',
		} );
	} );

	it( 'keeps the key for ssh alone, then removes it from the site and this computer', async () => {
		const calls = fakeClient();

		const connection = ( await openSiteSsh( 'token', 42 ) )!;
		const { identity } = connection;

		// Windows has no POSIX file modes.
		if ( process.platform !== 'win32' ) {
			expect( statSync( identity!.key ).mode & 0o777 ).toBe( 0o600 );
		}
		expect( readFileSync( identity!.knownHosts, 'utf8' ) ).toMatch( /^ssh\.wp\.com ssh-ed25519 / );
		await connection[ Symbol.asyncDispose ]();
		expect( existsSync( identity!.key ) ).toBe( false );
		expect( calls.at( -1 ) ).toEqual( [
			'POST',
			{ path: '/sites/42/studio-app/ssh-key', apiNamespace: 'wpcom/v2', method: 'DELETE' },
			{ sha256: added.sha256 },
			{},
		] );
	} );

	it( 'sends the key again while the connection is open, and follows the SSH user it then gets', async () => {
		vi.useFakeTimers();
		try {
			fakeClient();
			const connection = ( await openSiteSsh( 'token', 42 ) )!;
			const { post } = vi.mocked( wpcomClient ).mock.results[ 0 ].value.req;
			post.mockResolvedValueOnce( { ...added, ssh_user: 'live.wordpress.com-studio-2' } );

			await vi.advanceTimersByTimeAsync( 30 * 60 * 1000 );

			expect( post ).toHaveBeenCalledTimes( 2 );
			expect( post.mock.calls[ 1 ] ).toEqual( post.mock.calls[ 0 ] );
			expect( connection.destination ).toBe( 'live.wordpress.com-studio-2@ssh.wp.com' );

			await connection[ Symbol.asyncDispose ]();
			await vi.advanceTimersByTimeAsync( 60 * 60 * 1000 );
			// Only the removal followed.
			expect( post ).toHaveBeenCalledTimes( 3 );
		} finally {
			vi.useRealTimers();
		}
	} );

	it( "resolves to undefined, with SSH left as it is, when the site's plan has no SSH", async () => {
		const calls = fakeClient( 'ssh_feature_missing' );

		expect( await openSiteSsh( 'token', 42 ) ).toBeUndefined();
		expect( calls ).toHaveLength( 1 );
	} );
} );
