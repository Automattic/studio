/**
 * Cleans up after one isolated environment of `cli-e2e.ts`: stops its daemon and sites, keeps the
 * daemon logs CI asks for and deletes its folders.
 *
 * Runs in its own process and starts when stdin closes, which `cleanupCliEnv` does, and so does the
 * system when the test process is interrupted or killed before it gets there.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const [ cliMain, root, daemonHome ] = process.argv.slice( 2 );

process.stdin.resume().on( 'close', () => {
	spawnSync( process.execPath, [ cliMain, 'site', 'stop', '--all' ], {
		stdio: 'ignore',
		windowsHide: true,
	} );

	// CI sets this to keep the daemon logs, which record why a site process died, for upload.
	const keptLogsDir = process.env.STUDIO_E2E_DAEMON_LOGS_DIR;
	const daemonLogsDir = path.join( daemonHome, 'logs' );
	if ( keptLogsDir && fs.existsSync( daemonLogsDir ) ) {
		try {
			fs.cpSync( daemonLogsDir, path.resolve( keptLogsDir, path.basename( daemonHome ) ), {
				recursive: true,
			} );
		} catch {
			// Best effort: missing diagnostics must not fail the test.
		}
	}
	for ( const folder of [ root, daemonHome ] ) {
		fs.rmSync( folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
	}
} );
