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

// A fake REST client that records every request and answers with the site's SSH setting.
function fakeClient( setting: string ) {
	const calls: unknown[][] = [];
	const req = {
		get: vi.fn( async ( ...args: unknown[] ) => {
			calls.push( [ 'GET', ...args ] );
			return { setting };
		} ),
		post: vi.fn( async ( ...args: unknown[] ) => {
			calls.push( [ 'POST', ...args ] );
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
	it( 'turns SSH on when it is off, then adds a new OpenSSH key to the site', async () => {
		const calls = fakeClient( 'sftp' );

		await using connection = await openSiteSsh( 'token', 42 );

		expect( calls.slice( 1 ) ).toEqual( [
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
		const calls = fakeClient( 'ssh' );

		const connection = await openSiteSsh( 'token', 42 );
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
} );
