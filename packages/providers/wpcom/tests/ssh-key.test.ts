import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { windowsExecutable } from '../../ssh/private-folder';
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

	it( 'keeps the key for ssh alone, and removes it from this computer but not from the site', async () => {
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
		expect( calls ).toHaveLength( 1 );
	} );

	it.runIf( process.platform === 'win32' )(
		'keeps the key from others that the temporary folder on Windows is open to',
		async () => {
			const temporary = mkdtempSync( path.join( os.tmpdir(), 'studio-open-' ) );
			const icacls = windowsExecutable( 'icacls.exe' )!;
			const access = ( file: string ) => execFileSync( icacls, [ file ], { encoding: 'utf8' } );
			try {
				execFileSync( icacls, [ temporary, '/grant', '*S-1-5-11:(OI)(CI)M' ] );
				writeFileSync( path.join( temporary, 'other' ), '' );
				expect( access( path.join( temporary, 'other' ) ) ).toContain( 'Authenticated Users' );
				vi.stubEnv( 'TEMP', temporary );
				fakeClient();

				await using connection = ( await openSiteSsh( 'token', 42 ) )!;

				const { key } = connection.identity!;
				expect( path.dirname( path.dirname( key ) ) ).toBe( temporary );
				expect( access( key ) ).not.toContain( 'Authenticated Users' );
				expect( readFileSync( key, 'utf8' ) ).toMatch( /^-----BEGIN OPENSSH PRIVATE KEY-----\n/ );
			} finally {
				vi.unstubAllEnvs();
				rmSync( temporary, { recursive: true, force: true } );
			}
		}
	);

	it( 'sends the key again when another key change is running or WordPress.com fails', async () => {
		vi.useFakeTimers();
		try {
			const calls = fakeClient( 'ssh_keys_locked', 500 );
			const opening = openSiteSsh( 'token', 42 );
			await vi.advanceTimersByTimeAsync( 3000 );
			await using _connection = ( await opening )!;
			expect( calls ).toHaveLength( 3 );
		} finally {
			vi.useRealTimers();
		}
	} );

	it( 'uses one key for the sign-in and the site', async () => {
		const calls = fakeClient();
		const sent = async ( token: string, site: number ) => {
			await using _connection = ( await openSiteSsh( token, site ) )!;
			return ( calls.at( -1 )![ 2 ] as { key: string } ).key;
		};

		const key = await sent( 'token', 42 );

		expect( await sent( 'token', 42 ) ).toBe( key );
		expect( await sent( 'token', 43 ) ).not.toBe( key );
		expect( await sent( 'other token', 42 ) ).not.toBe( key );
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
			expect( post ).toHaveBeenCalledTimes( 2 );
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
