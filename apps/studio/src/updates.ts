import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { app, autoUpdater, clipboard, dialog } from 'electron';
import * as Sentry from '@sentry/electron/main';
import { isDevRelease } from '@studio/common/lib/dev-release';
import { sprintf, __ } from '@wordpress/i18n';
import {
	AUTO_UPDATE_INTERVAL_MS,
	NIGHTLY_UPDATE_TTL_MS,
	NO_OUTPUT_UPDATE_RETRY_MS,
} from 'src/constants';
import { sendIpcEventToRenderer, type AppUpdateStatus } from 'src/ipc-utils';
import { removeStaleShipItTempDirs } from 'src/lib/macos-update-install';
import { getExistingMainWindow } from 'src/main-window';
import { readDesktopState, updateDesktopState } from 'src/storage/desktop-state';
import type { IpcMainInvokeEvent } from 'electron';

type UpdpaterState =
	| 'init'
	| 'done' // done until further notice i.e. not polling
	| 'polling' // waiting until polling interval is reached
	| 'checking-for-update' // waiting for update server response
	| 'downloading'
	| 'waiting-for-restart'; // download is complete, app will update after restart

let updaterState: UpdpaterState = 'init';
let downloadedVersion: string | null = null;
// Target version for an in-flight download. Electron's autoUpdater doesn't name it until
// `update-downloaded`, so it's fetched from the feed separately and may stay null.
let availableVersion: string | null = null;
let lastError: { reason: 'read-only-volume' | 'generic'; detail?: string } | null = null;
// Which feed the updater is pointed at, so follow-up lookups query the same channel.
let activeChannel: 'nightly' | undefined;

let timeout: NodeJS.Timeout | null = null;

let showManualCheckDialogs = false;

// One quick retry per run of no-output failures, so a machine that keeps hitting the race falls
// back to hourly checks.
let retriedSoonAfterNoOutput = false;

const shouldPoll = process.env.NODE_ENV === 'production' && app.isPackaged;

const STUDIO_UPDATES_ENDPOINT = 'https://public-api.wordpress.com/wpcom/v2/studio-app/updates';

function buildUpdateFeedUrl( { channel }: { channel?: 'nightly' } = {} ): string {
	const url = new URL( STUDIO_UPDATES_ENDPOINT );
	url.searchParams.append( 'platform', process.platform );
	url.searchParams.append( 'studioArch', process.arch );
	url.searchParams.append( 'version', app.getVersion() );
	if ( channel ) {
		url.searchParams.append( 'channel', channel );
	}
	return url.toString();
}

export function getAutoUpdaterState() {
	return updaterState;
}

/**
 * Switches the autoUpdater feed to the nightly channel and immediately checks for an update.
 * On Linux, triggers a nightly poll directly since Electron's autoUpdater is not available.
 */
export function switchToNightlyAndUpdate(): void {
	if ( process.platform === 'linux' ) {
		console.log( 'Switching to nightly channel and polling for update (Linux)' );
		void pollLinuxUpdates( { channel: 'nightly' } );
		return;
	}
	const feedUrl = buildUpdateFeedUrl( { channel: 'nightly' } );
	console.log( `Switching to nightly channel and checking for update: ${ feedUrl }` );
	activeChannel = 'nightly';
	autoUpdater.setFeedURL( { url: feedUrl } );
	autoUpdater.checkForUpdates();
}

// NSURLErrorDomain: timed out, host not found, can't connect, connection lost, offline.
const MAC_NETWORK_ERROR_CODES = [ -1001, -1003, -1004, -1005, -1009 ];

/**
 * Errors that a later check may not hit, so they're retried rather than reported. On Windows
 * Squirrel's messages are localized, but the exception and frame names they include aren't.
 * Electron reads Update.exe's output when the process exits rather than when its output closes,
 * so while the main process is busy, as at launch, it can find no output yet: "Invalid result:".
 */
function classifyTransientUpdateError( err: Error ): 'lock' | 'network' | 'no-output' | null {
	if ( process.platform === 'darwin' ) {
		const code = 'code' in err ? err.code : undefined;
		return typeof code === 'number' && MAC_NETWORK_ERROR_CODES.includes( code ) ? 'network' : null;
	}
	if ( process.platform !== 'win32' ) {
		return null;
	}
	if ( err.message.includes( "Couldn't acquire lock" ) ) {
		return 'lock';
	}
	if ( /System\.Net\.(WebException|Sockets)/.test( err.message ) ) {
		return 'network';
	}
	if ( err.message.trim() === 'Invalid result:' ) {
		return 'no-output';
	}
	return null;
}

export function setupUpdates() {
	if ( process.env.E2E ) {
		console.log( 'Skipping update server setup in E2E tests' );
		updaterState = 'done';
		return;
	}

	if ( process.windowsStore ) {
		// The Microsoft Store updates MSIX installs, and the feed only serves Squirrel packages.
		console.log( 'Skipping update server setup in the Microsoft Store build' );
		updaterState = 'done';
		return;
	}

	if ( process.platform === 'linux' ) {
		// Electron's built-in autoUpdater is macOS/Windows only. On Linux we
		// poll the same WPCOM endpoint ourselves and show a dialog pointing
		// the user at the .deb to install manually.
		setupLinuxUpdates();
		return;
	}

	try {
		autoUpdater.setFeedURL( { url: buildUpdateFeedUrl() } );
	} catch ( error ) {
		// macOS rejects the feed when the running app has no code signature, as with the
		// unsigned x64 Electron binary in development on Intel Macs.
		console.warn( 'Failed to set the update feed URL', error );
	}

	autoUpdater.on( 'checking-for-update', () => {
		updaterState = 'checking-for-update';
		lastError = null;
		emitAppUpdateStatus( { requested: showManualCheckDialogs } );
	} );

	autoUpdater.on( 'update-available', async () => {
		console.log( 'Update available' );
		updaterState = 'downloading';
		lastError = null;
		availableVersion = null;
		emitAppUpdateStatus();

		if ( isDevRelease( app.getVersion() ) ) {
			await updateDesktopState( { lastNightlyUpdateCheck: Date.now() } );
		}

		// Before the notice, so the dialog can name the version it's downloading.
		availableVersion = await fetchAvailableVersion( { channel: activeChannel } );
		if ( availableVersion ) {
			emitAppUpdateStatus();
		}

		// The renderer reports this in the sidebar.
		showManualCheckDialogs = false;
	} );

	autoUpdater.on( 'update-not-available', async () => {
		if ( showManualCheckDialogs ) {
			await showUpdateUnavailableNotice();
		}

		availableVersion = null;
		lastError = null;
		retriedSoonAfterNoOutput = false;

		if ( ! shouldPoll ) {
			updaterState = 'done';
			emitAppUpdateStatus();
			return;
		}

		if ( isDevRelease( app.getVersion() ) ) {
			await updateDesktopState( { lastNightlyUpdateCheck: Date.now() } );
		}

		queueUpdateCheck();
		emitAppUpdateStatus();
	} );

	autoUpdater.on( 'error', ( err ) => {
		const transientError = classifyTransientUpdateError( err );
		if ( transientError ) {
			// The no-output race comes from a busy main process, so a check a minute later usually works.
			const retrySoon = transientError === 'no-output' && ! retriedSoonAfterNoOutput;
			retriedSoonAfterNoOutput ||= retrySoon;
			queueUpdateCheck( retrySoon ? NO_OUTPUT_UPDATE_RETRY_MS : AUTO_UPDATE_INTERVAL_MS );
			lastError =
				transientError === 'network'
					? { reason: 'generic', detail: __( 'Check your internet connection and try again.' ) }
					: null;
			emitAppUpdateStatus();
			return;
		}

		// Doesn't re-queue an update after an error.
		updaterState = 'done';

		const isReadOnlyVolumeError = 'code' in err && err.code === 8;
		if ( isReadOnlyVolumeError && process.platform === 'darwin' ) {
			void showReadOnlyVolumeError( err );
			return;
		}

		lastError = { reason: 'generic' };
		emitAppUpdateStatus();

		console.error( err );
		Sentry.captureException( err );
	} );

	autoUpdater.on( 'update-downloaded', async ( _event, releaseNotes, releaseName ) => {
		updaterState = 'waiting-for-restart';
		lastError = null;
		downloadedVersion = typeof releaseName === 'string' ? releaseName : null;
		console.log( 'Update has been downloaded', { version: downloadedVersion } );
		emitAppUpdateStatus();
	} );

	if ( ! shouldPoll ) {
		console.log( 'Skipping auto-updates', {
			env: process.env.NODE_ENV,
			isPackaged: app.isPackaged,
			version: app.getVersion(),
		} );
		return;
	}

	if ( process.platform === 'win32' && process.argv.includes( '--squirrel-firstrun' ) ) {
		queueUpdateCheck();
		return;
	}

	if ( process.platform === 'darwin' ) {
		void removeStaleShipItTempDirs();
	}

	if ( isDevRelease( app.getVersion() ) ) {
		// For nightly builds, respect a 24-hour TTL to avoid checking on every launch.
		// If the TTL hasn't elapsed, schedule the next check for the remaining time.
		void ( async () => {
			const userData = await readDesktopState();
			const lastCheck = userData.lastNightlyUpdateCheck ?? 0;
			const elapsed = Date.now() - lastCheck;
			if ( elapsed < NIGHTLY_UPDATE_TTL_MS ) {
				const remaining = NIGHTLY_UPDATE_TTL_MS - elapsed;
				console.log(
					`Nightly update check skipped, next check in ${ Math.round( remaining / 60000 ) } minutes`
				);
				updaterState = 'polling';
				timeout = setTimeout( () => {
					console.log( `Automatically checking for nightly update: ${ autoUpdater.getFeedURL() }` );
					autoUpdater.checkForUpdates();
				}, remaining );
				return;
			}
			console.log( `Checking for nightly update on app launch: ${ autoUpdater.getFeedURL() }` );
			autoUpdater.checkForUpdates();
		} )();
		return;
	}

	console.log( `Checking for update on app launch: ${ autoUpdater.getFeedURL() }` );
	autoUpdater.checkForUpdates();
}

export async function manualCheckForUpdates() {
	if ( updaterState === 'waiting-for-restart' ) {
		// Not a valid state to check for updates: the user should restart instead. Re-emitting
		// re-surfaces the sidebar card if they dismissed it, so the menu item still does something.
		console.log( 'Update has been already downloaded, proposing to restart again' );
		emitAppUpdateStatus( { requested: true } );
		return;
	}

	if ( updaterState === 'downloading' ) {
		console.log( 'Manually checking for update, but discovered a download is already in progress' );
		emitAppUpdateStatus( { requested: true } );
		return;
	}

	if ( updaterState === 'polling' && timeout ) {
		// We're manually checking ahead of the scheduled time
		clearTimeout( timeout );
	}

	// An automatic check or download may already be in progress when the user requests an
	// update, so we re-use the same event handlers for manual checks. This boolean signals
	// to the event handler that it should show a dialog.
	showManualCheckDialogs = true;

	if ( process.platform === 'linux' ) {
		if ( updaterState === 'checking-for-update' ) {
			console.log( 'Manually polling for Linux update, but a check is already in progress' );
			return;
		}
		console.log( 'Manually polling for Linux update' );
		void pollLinuxUpdates();
		return;
	}

	if ( updaterState === 'checking-for-update' ) {
		console.log( 'Manually checking for update, but discovered a check is already in progress' );
		emitAppUpdateStatus( { requested: true } );
	} else {
		console.log( `Manually checking for update: ${ autoUpdater.getFeedURL() }` );
		autoUpdater.checkForUpdates();
	}
}

export function isUpdateReadyToInstall() {
	return updaterState === 'waiting-for-restart';
}

function queueUpdateCheck( delayMs = AUTO_UPDATE_INTERVAL_MS ) {
	updaterState = 'polling';
	timeout = setTimeout( () => {
		console.log( `Automatically checking for update: ${ autoUpdater.getFeedURL() }` );
		autoUpdater.checkForUpdates();
	}, delayMs );
}

async function showUpdateUnavailableNotice() {
	showManualCheckDialogs = false;
	// The renderer answers with a toast: there's nothing to act on.
	void sendIpcEventToRenderer( 'app-update-not-available', { currentVersion: app.getVersion() } );
}

function setupLinuxUpdates() {
	if ( ! shouldPoll ) {
		console.log( 'Skipping Linux update checks', {
			env: process.env.NODE_ENV,
			isPackaged: app.isPackaged,
			version: app.getVersion(),
		} );
		return;
	}

	console.log( 'Polling for Linux update on app launch' );
	void pollLinuxUpdates();
}

async function pollLinuxUpdates( { channel }: { channel?: 'nightly' } = {} ) {
	updaterState = 'checking-for-update';
	// Later polls stay on the channel the user switched to.
	activeChannel = channel ?? activeChannel;

	try {
		const response = await fetch( buildUpdateFeedUrl( { channel: activeChannel } ) );

		if ( response.status === 204 ) {
			if ( showManualCheckDialogs ) {
				await showUpdateUnavailableNotice();
			}
			return;
		}

		if ( response.status === 404 ) {
			Sentry.captureException(
				new Error( `Linux updates endpoint returned 404 (arch=${ process.arch })` )
			);
			return;
		}

		if ( ! response.ok ) {
			Sentry.captureException(
				new Error( `Linux updates endpoint returned HTTP ${ response.status }` )
			);
			return;
		}

		const data = ( await response.json() ) as {
			version?: string;
			downloadUrl?: string;
			sha256?: string;
		};

		if ( ! data?.version || ! data?.downloadUrl ) {
			Sentry.captureException( new Error( 'Linux updates endpoint returned malformed response' ) );
			return;
		}

		await showLinuxUpdateAvailableNotice( data.version, data.downloadUrl, data.sha256 );
	} catch ( err ) {
		console.error( err );
		Sentry.captureException( err );
	} finally {
		showManualCheckDialogs = false;
		rescheduleLinuxOrFinish();
	}
}

function rescheduleLinuxOrFinish() {
	if ( ! shouldPoll ) {
		updaterState = 'done';
		return;
	}
	updaterState = 'polling';
	timeout = setTimeout( () => {
		console.log( 'Automatically polling for Linux update' );
		void pollLinuxUpdates();
	}, AUTO_UPDATE_INTERVAL_MS );
}

async function showLinuxUpdateAvailableNotice(
	version: string,
	downloadUrl: string,
	sha256?: string
) {
	const mainWindow = getExistingMainWindow();
	if ( ! mainWindow ) {
		return;
	}

	const actionDescription = __(
		'Clicking the button below will download the new package. When the download finishes, the install command will be copied to your clipboard.'
	);
	const followUpInstruction = __(
		'Quit WordPress Studio, open a terminal, and paste the command to install:'
	);

	const { response } = await dialog.showMessageBox( mainWindow, {
		type: 'info',
		buttons: [ __( 'Download & copy command' ), __( 'Later' ) ],
		title: __( 'New Version Available' ),
		// translators: %s is the version number, e.g. "1.9.0".
		message: sprintf( __( 'WordPress Studio %s is available' ), version ),
		detail: actionDescription,
		defaultId: 0,
		cancelId: 1,
	} );

	if ( response !== 0 ) {
		return;
	}

	let directory: string | undefined;
	try {
		const parsedUrl = new URL( downloadUrl );
		if ( parsedUrl.protocol !== 'https:' ) {
			throw new Error( 'Linux update download requires HTTPS' );
		}
		if ( sha256 !== undefined && ! /^[a-f0-9]{64}$/i.test( sha256 ) ) {
			throw new Error( 'Invalid Linux update checksum' );
		}

		directory = await mkdtemp( path.join( os.tmpdir(), 'studio-update-' ) );
		const packagePath = path.join( directory, 'studio.deb' );
		const download = await fetch( parsedUrl.toString() );
		if ( ! download.ok || ! download.body ) {
			throw new Error( 'Linux update download failed' );
		}
		if ( download.url && new URL( download.url ).protocol !== 'https:' ) {
			throw new Error( 'Linux update download redirected away from HTTPS' );
		}
		await pipeline(
			Readable.fromWeb( download.body as Parameters< typeof Readable.fromWeb >[ 0 ] ),
			createWriteStream( packagePath, { flags: 'wx', mode: 0o600 } )
		);
		if ( sha256 !== undefined ) {
			const hash = createHash( 'sha256' );
			for await ( const chunk of createReadStream( packagePath ) ) {
				hash.update( chunk );
			}
			if ( hash.digest( 'hex' ) !== sha256.toLowerCase() ) {
				throw new Error( 'Linux update checksum mismatch' );
			}
		}
		const command = `sudo apt install '${ packagePath.replace( /'/g, "'\\''" ) }'`;
		await clipboard.writeText( command );
		await dialog.showMessageBox( mainWindow, {
			type: 'info',
			buttons: [ __( 'OK' ) ],
			title: __( 'Download complete' ),
			message: __( 'The install command has been copied to your clipboard.' ),
			detail: `${ followUpInstruction }\n\n${ command }`,
		} );
	} catch ( error ) {
		if ( directory ) {
			await rm( directory, { recursive: true, force: true } );
		}
		Sentry.captureException( error );
		await dialog.showMessageBox( mainWindow, {
			type: 'error',
			buttons: [ __( 'OK' ) ],
			title: __( 'Download failed' ),
			message: __( 'The update could not be downloaded. Please try again.' ),
		} );
	}
}

function isAppRunningFromDMG(): boolean {
	if ( process.platform !== 'darwin' ) {
		return false;
	}

	const appPath = app.getPath( 'exe' );
	return appPath.startsWith( '/Volumes/' ) || appPath.startsWith( '/private/var/folders' );
}

async function showReadOnlyVolumeError( err: Error ) {
	let detailMessage = '';
	let detailPath = '';
	if ( isAppRunningFromDMG() ) {
		detailMessage = __(
			'WordPress Studio can only update automatically from the Applications folder. Please move WordPress Studio to Applications and try again.'
		);
		detailPath = sprintf(
			__( 'WordPress Studio is running from a disk image at: %s' ),
			app.getPath( 'exe' )
		);
	} else if ( ! app.isInApplicationsFolder() ) {
		detailMessage = __(
			'WordPress Studio can only update automatically from the Applications folder. Please move WordPress Studio to Applications and try again.'
		);
		detailPath = sprintf( __( 'WordPress Studio is running from: %s' ), app.getPath( 'exe' ) );
	} else {
		detailMessage = __(
			'WordPress Studio can only update from the writable Applications folder. Please check write permissions and try again.'
		);
		detailPath = sprintf( __( 'WordPress Studio is running from: %s' ), app.getPath( 'exe' ) );

		console.error( err );
	}

	lastError = { reason: 'read-only-volume', detail: `${ detailMessage }\n\n${ detailPath }` };

	emitAppUpdateStatus();
}

function buildAppUpdateStatus(): AppUpdateStatus {
	const currentVersion = app.getVersion();

	if ( lastError ) {
		return { state: 'error', currentVersion, ...lastError };
	}

	switch ( updaterState ) {
		case 'checking-for-update':
			return { state: 'checking', currentVersion };
		case 'downloading':
			return { state: 'downloading', currentVersion, newVersion: availableVersion };
		case 'waiting-for-restart':
			return { state: 'ready', currentVersion, newVersion: downloadedVersion ?? availableVersion };
		default:
			return { state: 'idle', currentVersion };
	}
}

function emitAppUpdateStatus( { requested }: { requested?: boolean } = {} ): void {
	const status = buildAppUpdateStatus();
	void sendIpcEventToRenderer(
		'app-update-status',
		requested ? { ...status, requested: true } : status
	);
}

/**
 * Looks up the version the feed is offering. Electron's autoUpdater withholds it until the
 * download finishes, so the renderer would otherwise have nothing to show while downloading.
 * Best-effort: any failure just leaves the version unnamed.
 */
async function fetchAvailableVersion( { channel }: { channel?: 'nightly' } = {} ): Promise<
	string | null
> {
	try {
		const response = await fetch( buildUpdateFeedUrl( { channel } ) );
		if ( ! response.ok ) {
			return null;
		}
		// Shapes differ by platform: Linux gets `{ version, downloadUrl }`, while macOS and
		// Windows get Squirrel's `{ url }`, whose path carries the version as a `v1.2.3` segment.
		const data = ( await response.json() ) as { version?: string; url?: string };
		return data?.version ?? versionFromUpdateUrl( data?.url ) ?? null;
	} catch {
		return null;
	}
}

function versionFromUpdateUrl( url: string | undefined ): string | null {
	if ( ! url ) {
		return null;
	}
	return /\/v(\d+\.\d+\.\d+[^/]*)\//.exec( url )?.[ 1 ] ?? null;
}

export async function getAppUpdateStatus( _event: IpcMainInvokeEvent ): Promise< AppUpdateStatus > {
	return buildAppUpdateStatus();
}

export async function checkForAppUpdates( _event: IpcMainInvokeEvent ): Promise< void > {
	await manualCheckForUpdates();
}

export async function installAppUpdate( _event: IpcMainInvokeEvent ): Promise< void > {
	if ( updaterState === 'waiting-for-restart' ) {
		autoUpdater.quitAndInstall();
	}
}
