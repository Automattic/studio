/**
 * @vitest-environment node
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	REOPEN_AFTER_INSTALL_SCRIPT,
	removeStaleShipItTempDirs,
} from 'src/lib/macos-update-install';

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
	'opens Studio only after the quitting process has exited and ShipIt has finished',
	async () => {
		const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-reopen-test-' ) );
		const shipItRunning = path.join( dir, 'shipit-running' );
		const openLog = path.join( dir, 'open.log' );
		// Stand-ins: `pgrep` finds ShipIt while the marker file exists, `open` records when it ran.
		fs.writeFileSync( path.join( dir, 'pgrep' ), `#!/bin/sh\ntest -e "${ shipItRunning }"\n`, {
			mode: 0o755,
		} );
		fs.writeFileSync(
			path.join( dir, 'open' ),
			`#!/bin/sh\necho "$(test -e "${ shipItRunning }" && echo shipit-running) $*" > "${ openLog }"\n`,
			{ mode: 0o755 }
		);
		const quittingStudio = spawn( 'sleep', [ '2' ] );
		const quittingStudioExited = new Promise( ( resolve ) => quittingStudio.on( 'exit', resolve ) );

		const helper = spawn(
			'/bin/sh',
			[
				'-c',
				REOPEN_AFTER_INSTALL_SCRIPT,
				'sh',
				'ShipIt',
				'/Applications/Studio.app',
				'30',
				String( quittingStudio.pid ),
			],
			{ env: { ...process.env, PATH: `${ dir }:${ process.env.PATH }` } }
		);
		await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );
		expect( fs.existsSync( openLog ) ).toBe( false );
		// ShipIt starts installing once Studio has exited.
		fs.writeFileSync( shipItRunning, '' );
		await quittingStudioExited;
		await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );
		expect( fs.existsSync( openLog ) ).toBe( false );
		fs.rmSync( shipItRunning );
		await new Promise( ( resolve ) => helper.on( 'exit', resolve ) );

		expect( fs.readFileSync( openLog, 'utf-8' ).trim() ).toBe(
			'/Applications/Studio.app --args --relaunched-after-update'
		);
		fs.rmSync( dir, { recursive: true, force: true } );
	},
	15_000
);
