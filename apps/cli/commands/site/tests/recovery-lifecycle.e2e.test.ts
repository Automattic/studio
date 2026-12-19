/**
 * @vitest-environment node
 *
 * Failed WordPress database bootstrap should leave a typed recovery listener
 * that status, stop, and a later start can reconcile without raw PID cleanup.
 */
import fs from 'fs';
import net from 'net';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	runCli,
	setupCliEnv,
	type CliEnv,
} from './helpers/cli-e2e';

function canConnect( port: number ): Promise< boolean > {
	return new Promise( ( resolve ) => {
		const socket = net.connect( { port, host: '127.0.0.1' } );
		socket.once( 'connect', () => {
			socket.destroy();
			resolve( true );
		} );
		socket.once( 'error', () => resolve( false ) );
	} );
}

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: recovery lifecycle', () => {
	let env: CliEnv | undefined;
	let sitePath = '';
	let port = 0;
	let sqlitePath = '';
	let sqliteBackup = '';

	beforeAll( async () => {
		env = setupCliEnv();
		sitePath = path.join( env.sitesDir, 'recovery-e2e-site' );

		const created = await runCli(
			[
				'site',
				'create',
				'--name',
				'Recovery E2E Site',
				'--path',
				sitePath,
				'--wp',
				'latest',
				'--no-start',
				'--skip-browser',
				'--skip-log-details',
			],
			env
		);
		expect( created.code, created.stderr ).toBe( 0 );

		port = Number( readConfigFile( env ).sites.find( ( site ) => site.path === sitePath )?.port );
		sqlitePath = path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
		sqliteBackup = `${ sqlitePath }.bak`;
		fs.copyFileSync( sqlitePath, sqliteBackup );
	}, 120_000 );

	afterAll( async () => {
		if ( ! env ) {
			return;
		}
		await runCli( [ 'site', 'stop', '--all' ], env );
		cleanupCliEnv( env );
		env = undefined;
	}, 60_000 );

	it(
		'reports recovery after a failed database bootstrap, then stops and restarts',
		{ tags: [ 'e2e' ], timeout: 180_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			fs.writeFileSync( sqlitePath, 'NOT A SQLITE DATABASE' );

			const startFailed = await runCli(
				[ 'site', 'start', '--path', sitePath, '--skip-browser', '--skip-log-details' ],
				env
			);
			expect( startFailed.code ).toBe( 1 );
			expect( startFailed.stderr ).toContain( 'WordPress failed to start' );
			expect( startFailed.stderr ).toContain( 'SQLite database connection failed' );
			expect( startFailed.stderr ).toContain( 'recovery' );
			expect( startFailed.stderr ).not.toMatch( /EADDRINUSE|already in use/i );

			const status = await runCli(
				[ 'site', 'status', '--path', sitePath, '--format', 'json' ],
				env
			);
			expect( status.code, status.stderr ).toBe( 0 );
			const statusJson = JSON.parse( status.stdout.trim() ) as {
				state?: string;
				isOnline?: boolean;
				recoveryError?: string;
			};
			expect( statusJson.state ).toBe( 'recovery' );
			expect( statusJson.isOnline ).toBe( false );
			expect( statusJson.recoveryError ).toContain( 'SQLite database connection failed' );
			expect( await canConnect( port ) ).toBe( true );

			const stop = await runCli( [ 'site', 'stop', '--path', sitePath ], env );
			expect( stop.code, stop.stderr ).toBe( 0 );
			expect( stop.stderr + stop.stdout ).toContain( 'recovery listener stopped' );
			expect( await canConnect( port ) ).toBe( false );

			const stoppedStatus = await runCli(
				[ 'site', 'status', '--path', sitePath, '--format', 'json' ],
				env
			);
			expect( JSON.parse( stoppedStatus.stdout.trim() ).state ).toBe( 'offline' );

			fs.copyFileSync( sqliteBackup, sqlitePath );

			const restarted = await runCli(
				[ 'site', 'start', '--path', sitePath, '--skip-browser', '--skip-log-details' ],
				env
			);
			expect( restarted.code, restarted.stderr ).toBe( 0 );

			const online = await runCli(
				[ 'site', 'status', '--path', sitePath, '--format', 'json' ],
				env
			);
			expect( JSON.parse( online.stdout.trim() ).state ).toBe( 'online' );
		}
	);
} );
