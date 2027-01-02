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
import { isDataSavingNetwork } from 'src/lib/data-saving-network';
import { removeStaleShipItTempDirs } from 'src/lib/macos-update-install';
import { shellOpenExternalWrapper } from 'src/lib/shell-open-external-wrapper';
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
// An update the feed offers but that waits for the user's click, because the network saves data.
let updateAwaitsDownload = false;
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
 * so while the main process is busy, as at launch, it can find no output yet: "Invalid result:",
 * or, when Update.exe fails, "Command failed: <exit code>" with none of the reason it printed.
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
	const message = err.message.trim();
	if ( message === 'Invalid result:' || /^Command failed: \S+$/.test( message ) ) {
		return 'no-output';
	}
	return null;
}

export function setupUpdates( { onUpdateReady }: { onUpdateReady?: () => void } = {} ) {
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
		updateAwaitsDownload = false;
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
		updateAwaitsDownload = false;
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
					? { reason: 'generic', detail: __( 'Check your internet connection.' ) }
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

		// Electron's message when Update.exe isn't next to the app's folder, as in a copy of the app
		// that the installer didn't set up.
		if ( process.platform === 'win32' && err.message === 'Can not find Squirrel' ) {
			console.warn( 'Update.exe is missing, so this copy of the app cannot update itself' );
			lastError = {
				reason: 'generic',
				detail: __(
					'This copy of WordPress Studio can’t update itself. Download the latest installer and run it to get updates.'
				),
			};
			emitAppUpdateStatus();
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
		onUpdateReady?.();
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
					void checkForUpdatesAutomatically();
				}, remaining );
				return;
			}
			console.log( `Checking for nightly update on app launch: ${ autoUpdater.getFeedURL() }` );
			void checkForUpdatesAutomatically();
		} )();
		return;
	}

	console.log( `Checking for update on app launch: ${ autoUpdater.getFeedURL() }` );
	void checkForUpdatesAutomatically();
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

/**
 * `autoUpdater.checkForUpdates()` downloads whatever it finds, so on a network that saves data
 * this only asks the feed, and leaves the download to the user's click.
 */
async function checkForUpdatesAutomatically() {
	const stateAtStart = updaterState;
	if ( ! ( await isDataSavingNetwork() ) ) {
		if ( updaterState === stateAtStart ) {
			autoUpdater.checkForUpdates();
		}
		return;
	}

	console.log( 'The network saves data: checking for an update without downloading it' );
	const update = await fetchFeedUpdate( { channel: activeChannel } );
	// A check the user started in the meantime takes over.
	if ( updaterState !== stateAtStart ) {
		return;
	}
	updateAwaitsDownload = update.available;
	availableVersion = update.version;
	lastError = null;
	queueUpdateCheck();
	emitAppUpdateStatus();
}

function queueUpdateCheck( delayMs = AUTO_UPDATE_INTERVAL_MS ) {
	updaterState = 'polling';
	timeout = setTimeout( () => {
		console.log( `Automatically checking for update: ${ autoUpdater.getFeedURL() }` );
		void checkForUpdatesAutomatically();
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

		const data = ( await response.json() ) as { version?: string; downloadUrl?: string };

		if ( ! data?.version || ! data?.downloadUrl ) {
			Sentry.captureException( new Error( 'Linux updates endpoint returned malformed response' ) );
			return;
		}

		await showLinuxUpdateAvailableNotice( data.version, data.downloadUrl );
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

async function showLinuxUpdateAvailableNotice( version: string, downloadUrl: string ) {
	const mainWindow = getExistingMainWindow();
	if ( ! mainWindow ) {
		return;
	}

	const command = `sudo apt install ~/Downloads/${ debFilenameFromUrl( downloadUrl ) }`;
	const actionDescription = __(
		'Clicking the button below will download the new package and copy the install command to your clipboard.'
	);
	const followUpInstruction = __(
		'Once the download finishes, quit WordPress Studio, open a terminal, and paste the command to install:'
	);

	const { response } = await dialog.showMessageBox( mainWindow, {
		type: 'info',
		buttons: [ __( 'Download & copy command' ), __( 'Later' ) ],
		title: __( 'New Version Available' ),
		// translators: %s is the version number, e.g. "1.9.0".
		message: sprintf( __( 'WordPress Studio %s is available' ), version ),
		detail: `${ actionDescription }\n\n${ followUpInstruction }\n\n${ command }`,
		defaultId: 0,
		cancelId: 1,
	} );

	if ( response !== 0 ) {
		return;
	}

	try {
		const parsedUrl = new URL( downloadUrl );
		if ( ! [ 'http:', 'https:' ].includes( parsedUrl.protocol ) ) {
			Sentry.captureException(
				new Error( `Unexpected protocol in downloadUrl: ${ parsedUrl.protocol }` )
			);
			return;
		}
		await clipboard.writeText( command );
		void shellOpenExternalWrapper( parsedUrl.toString() );
	} catch {
		Sentry.captureException( new Error( `Malformed downloadUrl: ${ downloadUrl }` ) );
	}
}

function debFilenameFromUrl( downloadUrl: string ): string {
	try {
		const filename = new URL( downloadUrl ).pathname.split( '/' ).pop() ?? '';
		if ( /^[A-Za-z0-9._~+-]+\.deb$/.test( filename ) ) {
			return filename;
		}
	} catch {
		// ignore
	}
	return 'studio.deb';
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
			'Move WordPress Studio to the Applications folder to enable automatic updates.'
		);
		detailPath = sprintf(
			__( 'WordPress Studio is running from a disk image at: %s' ),
			app.getPath( 'exe' )
		);
	} else if ( ! app.isInApplicationsFolder() ) {
		detailMessage = __(
			'Move WordPress Studio to the Applications folder to enable automatic updates.'
		);
		detailPath = sprintf( __( 'WordPress Studio is running from: %s' ), app.getPath( 'exe' ) );
	} else {
		detailMessage = __(
			'Check that you have write permission for WordPress Studio in the Applications folder.'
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
			return updateAwaitsDownload
				? { state: 'available', currentVersion, newVersion: availableVersion }
				: { state: 'idle', currentVersion };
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
	return ( await fetchFeedUpdate( { channel } ) ).version;
}

/** Asks the feed whether it offers an update, which it answers with 204 when it doesn't. */
async function fetchFeedUpdate( { channel }: { channel?: 'nightly' } = {} ): Promise< {
	available: boolean;
	version: string | null;
} > {
	try {
		const response = await fetch( buildUpdateFeedUrl( { channel } ) );
		if ( response.status !== 200 ) {
			return { available: false, version: null };
		}
		// Shapes differ by platform: Linux gets `{ version, downloadUrl }`, while macOS and
		// Windows get Squirrel's `{ url }`, whose path carries the version as a `v1.2.3` segment.
		const data = ( await response.json() ) as { version?: string; url?: string };
		return { available: true, version: data?.version ?? versionFromUpdateUrl( data?.url ) ?? null };
	} catch {
		return { available: false, version: null };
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
