import { app } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Squirrel.Mac's ShipIt swaps the app bundle for a downloaded update once Studio quits. Copying a
 * large bundle takes minutes, and if the old app is opened meanwhile and downloads the update
 * again, it deletes the files ShipIt is installing from and the install fails.
 */

const RELAUNCHED_AFTER_UPDATE_ARG = '--relaunched-after-update';

const SHIPIT_POLL_MS = 250;
const MAX_INSTALL_WAIT_MS = 15 * 60 * 1000;
const STALE_TEMP_DIR_AGE_MS = 60 * 60 * 1000;

function readInfoPlistString( appBundlePath: string, key: string ): string | null {
	try {
		const plist = fs.readFileSync( path.join( appBundlePath, 'Contents', 'Info.plist' ), 'utf-8' );
		return (
			new RegExp( `<key>${ key }</key>\\s*<string>([^<]+)</string>` ).exec( plist )?.[ 1 ] ?? null
		);
	} catch {
		return null;
	}
}

function readBundleIdentifier( appBundlePath: string ): string | null {
	return readInfoPlistString( appBundlePath, 'CFBundleIdentifier' );
}

/**
 * A `pgrep -f` pattern for the app's ShipIt, which runs as `…/ShipIt <bundle id>.ShipIt <state>`.
 * Requiring the executable name keeps other commands that mention the job's folders from matching.
 */
function getShipItProcessPattern( bundleId: string ): string {
	return `[S]hipIt ${ bundleId }.ShipIt`;
}

function isShipItRunning( bundleId: string ): boolean {
	return (
		spawnSync( 'pgrep', [ '-f', getShipItProcessPattern( bundleId ) ], { stdio: 'ignore' } )
			.status === 0
	);
}

function getAppBundlePath(): string {
	// `<bundle>.app/Contents/MacOS/<executable>`
	return path.resolve( app.getPath( 'exe' ), '..', '..', '..' );
}

const WAIT_FOR_PID_ARG = '--wait-for-pid';
const MAX_QUIT_WAIT_MS = 60 * 1000;

function isProcessRunning( pid: number ): boolean {
	try {
		process.kill( pid, 0 );
		return true;
	} catch {
		return false;
	}
}

/**
 * Blocks until the process `pid` has exited, at most `timeoutMs`. Returns false on timeout.
 */
export function waitForProcessExit( pid: number, timeoutMs: number ): boolean {
	const deadline = Date.now() + timeoutMs;
	while ( isProcessRunning( pid ) ) {
		if ( Date.now() >= deadline ) {
			return false;
		}
		Atomics.wait( new Int32Array( new SharedArrayBuffer( 4 ) ), 0, 0, SHIPIT_POLL_MS );
	}
	return true;
}

/**
 * Opens a new instance of Studio through Launch Services right away, so its Dock icon starts
 * bouncing, and has it wait for this process to exit in `waitForQuittingInstance`.
 */
function reopenOnceExited( appBundlePath: string, extraArgs: string[] = [] ) {
	spawn(
		'/usr/bin/open',
		[ '-n', appBundlePath, '--args', `${ WAIT_FOR_PID_ARG }=${ process.pid }`, ...extraArgs ],
		{ detached: true, stdio: 'ignore' }
	).unref();
}

/**
 * Called before Studio takes its single-instance lock: when opened by `reopenOnceExited`, holds the
 * launch until the instance that opened it has quit and released the lock.
 */
export function waitForQuittingInstance(): void {
	if ( process.platform !== 'darwin' ) {
		return;
	}
	const pid = Number(
		process.argv.find( ( arg ) => arg.startsWith( `${ WAIT_FOR_PID_ARG }=` ) )?.split( '=' )[ 1 ]
	);
	if ( Number.isInteger( pid ) && pid > 0 ) {
		waitForProcessExit( pid, MAX_QUIT_WAIT_MS );
	}
}

let reopenScheduled = false;

/**
 * Studio is opened again while it quits with a downloaded update, as after "Restart to Apply
 * Updates". `app.relaunch()` would start the old bundle before ShipIt replaces it, and that old
 * copy keeps running, since ShipIt's own relaunch then finds Studio already open. Instead, opens
 * a new instance that waits for this one to exit, then for the install in
 * `waitForRunningUpdateInstall`. Returns true when it took over the relaunch.
 */
export function reopenAfterUpdateInstall(): boolean {
	if ( reopenScheduled ) {
		return true;
	}
	if ( process.platform !== 'darwin' || ! app.isPackaged || process.env.E2E ) {
		return false;
	}

	const appBundlePath = getAppBundlePath();
	const bundleId = readBundleIdentifier( appBundlePath );
	// ShipIt starts when the update finishes downloading and waits for Studio to quit.
	if ( ! bundleId || ! isShipItRunning( bundleId ) ) {
		return false;
	}

	console.log( 'Studio will open again once the update is installed' );
	reopenScheduled = true;
	reopenOnceExited( appBundlePath );
	return true;
}

/**
 * When Studio is opened while ShipIt installs an update, holds the launch until ShipIt is done.
 * The app hasn't finished launching, so its Dock icon keeps bouncing meanwhile. If this process
 * started from the old bundle, it then quits and opens the installed one. Returns true when it took
 * over the launch.
 */
export function waitForRunningUpdateInstall(): boolean {
	if ( process.platform !== 'darwin' || ! app.isPackaged || process.env.E2E ) {
		return false;
	}

	const appBundlePath = getAppBundlePath();
	const bundleId = readBundleIdentifier( appBundlePath );
	if ( ! bundleId || ! isShipItRunning( bundleId ) ) {
		return false;
	}

	console.log( 'An update is being installed, Studio opens once it is done' );
	const deadline = Date.now() + MAX_INSTALL_WAIT_MS;
	while ( isShipItRunning( bundleId ) && Date.now() < deadline ) {
		Atomics.wait( new Int32Array( new SharedArrayBuffer( 4 ) ), 0, 0, SHIPIT_POLL_MS );
	}

	const installedVersion = readInfoPlistString( appBundlePath, 'CFBundleShortVersionString' );
	if (
		! installedVersion ||
		installedVersion === app.getVersion() ||
		// Opened by the step below already, so a version that still differs isn't an install.
		process.argv.includes( RELAUNCHED_AFTER_UPDATE_ARG )
	) {
		return false;
	}

	console.log( `Opening the installed version ${ installedVersion }` );
	reopenOnceExited( appBundlePath, [ RELAUNCHED_AFTER_UPDATE_ARG ] );
	app.exit( 0 );
	return true;
}

/**
 * Removes the working copies ShipIt leaves in the temp directory when an install fails: each is a
 * full copy of the app. Called at launch, once a running install has finished.
 */
export async function removeStaleShipItTempDirs(
	bundleId = readBundleIdentifier( getAppBundlePath() ),
	tmpDir = os.tmpdir(),
	now = Date.now()
): Promise< void > {
	if ( ! bundleId ) {
		return;
	}
	const entries = await fs.promises.readdir( tmpDir, { withFileTypes: true } ).catch( () => [] );
	for ( const entry of entries ) {
		if ( ! entry.isDirectory() || ! entry.name.startsWith( `${ bundleId }.ShipIt.` ) ) {
			continue;
		}
		const dirPath = path.join( tmpDir, entry.name );
		try {
			const { mtimeMs } = await fs.promises.stat( dirPath );
			if ( now - mtimeMs >= STALE_TEMP_DIR_AGE_MS ) {
				await fs.promises.rm( dirPath, { recursive: true, force: true } );
				console.log( `Removed leftover update copy ${ dirPath }` );
			}
		} catch ( error ) {
			console.warn( `Failed to remove leftover update copy ${ dirPath }`, error );
		}
	}
}
