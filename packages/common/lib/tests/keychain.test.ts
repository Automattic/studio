import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
import { getKeychain } from '@studio/common/lib/keychain';

const spawn = vi.hoisted( () => vi.fn() );
vi.mock( 'node:child_process', () => ( { spawn } ) );

// `security` exits before reading its input, so writing to its stdin fails with EPIPE.
function securityExiting( code: number, stdout = '' ) {
	const child = Object.assign( new EventEmitter(), {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		stdin: new Writable( {
			write( _chunk, _encoding, callback ) {
				callback( Object.assign( new Error( 'write EPIPE' ), { code: 'EPIPE' } ) );
			},
		} ),
	} );
	setImmediate( () => {
		child.stdout.emit( 'data', stdout );
		child.emit( 'close', code );
	} );
	return child;
}

beforeEach( () => {
	Object.defineProperty( process, 'platform', { value: 'darwin', configurable: true } );
	vi.stubEnv( 'STUDIO_SECRET_STORE', 'keychain' );
} );

it( 'reads an entry when security closes its stdin early', async () => {
	spawn.mockImplementation( () =>
		securityExiting( 0, Buffer.from( 'token' ).toString( 'base64' ) )
	);
	const keychain = await getKeychain();

	await expect( keychain?.read( 'wpcom.token' ) ).resolves.toBe( 'token' );
} );

it( 'reports a failed write when security closes its stdin early', async () => {
	spawn.mockImplementation( () => securityExiting( 1 ) );
	const keychain = await getKeychain();

	await expect( keychain?.write( 'wpcom.token', 'token' ) ).rejects.toThrow(
		'Could not write wpcom.token to the keychain'
	);
} );
