/**
 * @vitest-environment node
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeStaleShipItTempDirs, waitForProcessExit } from 'src/lib/macos-update-install';

it( 'removes only stale ShipIt temp copies of this app', async () => {
	const tmpDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-shipit-test-' ) );
	const now = Date.now();
	const old = new Date( now - 2 * 60 * 60 * 1000 );
	const make = ( name: string, mtime?: Date ) => {
		const dir = path.join( tmpDir, name );
		fs.mkdirSync( dir );
		if ( mtime ) fs.utimesSync( dir, mtime, mtime );
		return dir;
	};
	const stale = make( 'com.electron.studio.ShipIt.AbCdEfGh', old );
	const fresh = make( 'com.electron.studio.ShipIt.IjKlMnOp' );
	const otherApp = make( 'com.example.other.ShipIt.QrStUvWx', old );

	await removeStaleShipItTempDirs( 'com.electron.studio', tmpDir, now );

	expect( [ stale, fresh, otherApp ].map( ( dir ) => fs.existsSync( dir ) ) ).toEqual( [
		false,
		true,
		true,
	] );
	fs.rmSync( tmpDir, { recursive: true, force: true } );
} );

it.skipIf( process.platform === 'win32' )(
	'waits for a process to exit, and gives up at the timeout',
	async () => {
		// Not a child of the test, which would linger unreaped while the wait blocks the event loop.
		const pid = Number(
			execFileSync( '/bin/sh', [
				'-c',
				'sleep 0.6 </dev/null >/dev/null 2>&1 & echo $!',
			] ).toString()
		);
		const started = Date.now();

		expect( waitForProcessExit( pid, 100 ) ).toBe( false );
		expect( waitForProcessExit( pid, 5000 ) ).toBe( true );
		expect( Date.now() - started ).toBeGreaterThanOrEqual( 400 );
	}
);
