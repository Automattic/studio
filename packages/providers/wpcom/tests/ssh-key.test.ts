import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wpcomClient } from '../api';
import { openSiteSsh } from '../ssh-key';

vi.mock( '../api' );

const added = {
	name: 'studio',
	ssh_user: 'live.wordpress.com-studio',
	host: 'ssh.wp.com',
	port: 22,
};

// A fake REST client that records every request, and refuses the site's first keys with these
// error codes, or HTTP statuses.
function fakeClient( ...refusals: ( string | number )[] ) {
	const calls: unknown[][] = [];
	const req = {
		post: vi.fn( async ( ...args: unknown[] ) => {
			calls.push( [ 'POST', ...args ] );
			const refusal = ( args[ 0 ] as { path: string } ).path.endsWith( '/ssh-key' )
				? refusals.shift()
				: undefined;
			if ( refusal ) {
				throw Object.assign(
					new Error( 'Refused' ),
					typeof refusal === 'number' ? { statusCode: refusal } : { code: refusal }
				);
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
		const blob = Buffer.from(
			( calls[ 0 ][ 2 ] as { key: string } ).key.split( ' ' )[ 1 ],
			'base64'
		);
		expect( calls.at( -1 ) ).toEqual( [
			'POST',
			{ path: '/sites/42/studio-app/ssh-key', apiNamespace: 'wpcom/v2', method: 'DELETE' },
			{
				sha256: `SHA256:${ createHash( 'sha256' )
					.update( blob )
					.digest( 'base64' )
					.replace( /=+$/, '' ) }`,
			},
			{},
		] );
	} );

	it( 'sends a key again when another key change is running or WordPress.com fails, to add it and to remove it', async () => {
		vi.useFakeTimers();
		try {
			const calls = fakeClient( 'ssh_keys_locked', 500 );
			const opening = openSiteSsh( 'token', 42 );
			await vi.advanceTimersByTimeAsync( 3000 );
			const connection = ( await opening )!;
			expect( calls ).toHaveLength( 3 );

			const { post } = vi.mocked( wpcomClient ).mock.results[ 0 ].value.req;
			post.mockRejectedValueOnce( Object.assign( new Error(), { code: 'ssh_keys_locked' } ) );
			const closing = connection[ Symbol.asyncDispose ]();
			await vi.advanceTimersByTimeAsync( 1500 );
			await closing;
			expect( calls.at( -1 )?.[ 1 ] ).toMatchObject( { method: 'DELETE' } );
		} finally {
			vi.useRealTimers();
		}
	} );

	it( 'gives the turns of a chat one key for the sign-in and the site, and leaves it on the site', async () => {
		const calls = fakeClient();
		const sent = async ( token: string, site: number ) => {
			await using _connection = ( await openSiteSsh( token, site, { keep: true } ) )!;
			return ( calls.at( -1 )![ 2 ] as { key: string } ).key;
		};

		const key = await sent( 'token', 42 );

		expect( await sent( 'token', 42 ) ).toBe( key );
		expect( await sent( 'token', 43 ) ).not.toBe( key );
		expect( await sent( 'other token', 42 ) ).not.toBe( key );
		expect( calls ).toHaveLength( 4 );
	} );

	it( 'removes a key WordPress.com may have kept when it can’t add it', async () => {
		const calls = fakeClient( 'invalid_input_invalid_key' );

		await expect( openSiteSsh( 'token', 42 ) ).rejects.toThrow( 'Refused' );
		expect( calls.at( -1 )?.[ 1 ] ).toMatchObject( { method: 'DELETE' } );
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
