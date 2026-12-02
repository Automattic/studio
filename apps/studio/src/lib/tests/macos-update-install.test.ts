/**
 * @vitest-environment node
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REOPEN_SCRIPT, removeStaleShipItTempDirs } from 'src/lib/macos-update-install';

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
	'opens Studio, with the given argument, only once the quitting process has exited',
	async () => {
		const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-reopen-test-' ) );
		const openLog = path.join( dir, 'open.log' );
		// Stand-in for `open` that records its arguments.
		fs.writeFileSync( path.join( dir, 'open' ), `#!/bin/sh\necho "$*" >> "${ openLog }"\n`, {
			mode: 0o755,
		} );
		const runHelper = ( pid: number, arg?: string ) =>
			spawn(
				'/bin/sh',
				[
					'-c',
					REOPEN_SCRIPT,
					'sh',
					'/Applications/Studio.app',
					String( pid ),
					...( arg ? [ arg ] : [] ),
				],
				{ env: { ...process.env, PATH: `${ dir }:${ process.env.PATH }` } }
			);
		const exited = ( child: ReturnType< typeof spawn > ) =>
			new Promise( ( resolve ) => child.on( 'exit', resolve ) );

		const quittingStudio = spawn( 'sleep', [ '1.5' ] );
		const helper = runHelper( quittingStudio.pid!, '--relaunched-after-update' );
		await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
		expect( fs.existsSync( openLog ) ).toBe( false );
		await exited( quittingStudio );
		await exited( helper );
		expect( fs.readFileSync( openLog, 'utf-8' ) ).toBe(
			'/Applications/Studio.app --args --relaunched-after-update\n'
		);

		fs.rmSync( openLog );
		const alreadyExited = spawn( 'true' );
		await exited( alreadyExited );
		await exited( runHelper( alreadyExited.pid! ) );
		expect( fs.readFileSync( openLog, 'utf-8' ) ).toBe( '/Applications/Studio.app\n' );

		fs.rmSync( dir, { recursive: true, force: true } );
	},
	15_000
);
