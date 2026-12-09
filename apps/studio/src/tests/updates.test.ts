/**
 * @vitest-environment node
 */
import {
	app,
	autoUpdater,
	clipboard,
	dialog,
	shell,
	type MessageBoxOptions,
	type IpcMainInvokeEvent,
} from 'electron';
import * as Sentry from '@sentry/electron/main';
import { vi } from 'vitest';
import { AUTO_UPDATE_INTERVAL_MS, NO_OUTPUT_UPDATE_RETRY_MS } from 'src/constants';
import { sendIpcEventToRenderer, type AppUpdateStatus } from 'src/ipc-utils';
import { isDataSavingNetwork } from 'src/lib/data-saving-network';
import {
	checkForAppUpdates,
	manualCheckForUpdates,
	setupUpdates,
	switchToNightlyAndUpdate,
} from 'src/updates';

function getLastDialogOptions(): MessageBoxOptions {
	const lastCall = vi.mocked( dialog.showMessageBox ).mock.lastCall as unknown as [
		unknown,
		MessageBoxOptions,
	];
	return lastCall[ 1 ];
}

vi.mock( 'src/main-window', () => ( {
	getMainWindow: vi.fn().mockResolvedValue( {
		isDestroyed: () => false,
		webContents: { isDestroyed: () => false, send: vi.fn() },
	} ),
	getExistingMainWindow: vi.fn().mockReturnValue( {
		isDestroyed: () => false,
		webContents: { isDestroyed: () => false, send: vi.fn() },
	} ),
} ) );

vi.mock( 'src/lib/data-saving-network', () => ( {
	isDataSavingNetwork: vi.fn().mockResolvedValue( false ),
} ) );

vi.mock( 'src/ipc-utils', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('src/ipc-utils') >() ),
	sendIpcEventToRenderer: vi.fn().mockResolvedValue( undefined ),
} ) );

function getEmittedStatuses(): AppUpdateStatus[] {
	return vi
		.mocked( sendIpcEventToRenderer )
		.mock.calls.filter( ( [ channel ] ) => channel === 'app-update-status' )
		.map( ( [ , status ] ) => status as AppUpdateStatus );
}

function getLastEmittedStatus(): AppUpdateStatus | undefined {
	return getEmittedStatuses().at( -1 );
}

const originalFetch = global.fetch;
const originalPlatform = process.platform;
const originalArch = process.arch;

beforeEach( () => {
	Object.defineProperty( process, 'platform', { value: 'linux', configurable: true } );
	Object.defineProperty( process, 'arch', { value: 'arm64', configurable: true } );
	vi.mocked( app.getVersion ).mockReturnValue( '1.8.2' );
	// shell.openExternal isn't part of the global electron mock in vitest.setup.ts.
	( shell as unknown as { openExternal: ReturnType< typeof vi.fn > } ).openExternal = vi
		.fn()
		.mockResolvedValue( undefined );
} );

afterEach( () => {
	global.fetch = originalFetch;
	Object.defineProperty( process, 'platform', { value: originalPlatform, configurable: true } );
	Object.defineProperty( process, 'arch', { value: originalArch, configurable: true } );
} );

describe( 'Linux updater', () => {
	it( 'shows the download dialog with the install command and opens the browser on Download', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 200,
			ok: true,
			json: async () => ( {
				version: '1.9.0',
				downloadUrl: 'https://appscdn.example.com/path/studio_1.9.0_arm64.deb',
			} ),
		} as Response );
		vi.mocked( dialog.showMessageBox ).mockResolvedValue( {
			response: 0,
			checkboxChecked: false,
		} );

		await manualCheckForUpdates();

		await vi.waitFor( () => {
			expect( dialog.showMessageBox ).toHaveBeenCalled();
		} );

		const args = getLastDialogOptions();
		expect( args.message ).toContain( '1.9.0' );
		expect( args.detail ).toContain( 'sudo apt install ~/Downloads/studio_1.9.0_arm64.deb' );

		expect( shell.openExternal ).toHaveBeenCalledWith(
			'https://appscdn.example.com/path/studio_1.9.0_arm64.deb'
		);
	} );

	it( 'copies the install command to the clipboard when the user clicks the primary button', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 200,
			ok: true,
			json: async () => ( {
				version: '1.9.0',
				downloadUrl: 'https://appscdn.example.com/path/studio_1.9.0_arm64.deb',
			} ),
		} as Response );
		vi.mocked( dialog.showMessageBox ).mockResolvedValue( {
			response: 0,
			checkboxChecked: false,
		} );

		await manualCheckForUpdates();

		await vi.waitFor( () => {
			expect( shell.openExternal ).toHaveBeenCalled();
		} );

		expect( clipboard.writeText ).toHaveBeenCalledWith(
			'sudo apt install ~/Downloads/studio_1.9.0_arm64.deb'
		);
	} );

	it( 'does not copy to the clipboard or open the browser when the user dismisses the dialog', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 200,
			ok: true,
			json: async () => ( {
				version: '1.9.0',
				downloadUrl: 'https://appscdn.example.com/path/studio_1.9.0_arm64.deb',
			} ),
		} as Response );
		vi.mocked( dialog.showMessageBox ).mockResolvedValue( {
			response: 1,
			checkboxChecked: false,
		} );

		await manualCheckForUpdates();

		await vi.waitFor( () => {
			expect( dialog.showMessageBox ).toHaveBeenCalled();
		} );

		expect( clipboard.writeText ).not.toHaveBeenCalled();
		expect( shell.openExternal ).not.toHaveBeenCalled();
	} );

	it( 'tells the renderer there is no update on a manual check when the server returns 204', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 204,
			ok: true,
		} as Response );

		await manualCheckForUpdates();

		await vi.waitFor( () => {
			expect( sendIpcEventToRenderer ).toHaveBeenCalledWith( 'app-update-not-available', {
				currentVersion: '1.8.2',
			} );
		} );
		expect( dialog.showMessageBox ).not.toHaveBeenCalled();
	} );

	it( 'reports to Sentry and shows no dialog when the server returns an error status', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 500,
			ok: false,
		} as Response );

		await manualCheckForUpdates();

		await vi.waitFor( () => {
			expect( Sentry.captureException ).toHaveBeenCalled();
		} );

		expect( dialog.showMessageBox ).not.toHaveBeenCalled();
		expect( shell.openExternal ).not.toHaveBeenCalled();
	} );
} );

describe( 'update status emissions', () => {
	function setupDarwinUpdates() {
		Object.defineProperty( process, 'platform', { value: 'darwin', configurable: true } );
		setupUpdates();
	}

	function getHandler( event: string ) {
		const calls = vi.mocked( autoUpdater.on ).mock.calls as unknown as [
			string,
			( ...args: unknown[] ) => Promise< void > | void,
		][];
		return calls.find( ( [ name ] ) => name === event )?.[ 1 ];
	}

	beforeEach( () => {
		// setupUpdates registers listeners on the shared autoUpdater mock; without clearing,
		// getHandler would find the previous test's handler and its stale module state.
		vi.mocked( autoUpdater.on ).mockClear();
		vi.mocked( sendIpcEventToRenderer ).mockClear();
		vi.mocked( dialog.showMessageBox ).mockClear();
	} );

	it( 'still handles updater events when the feed URL is rejected', async () => {
		vi.mocked( autoUpdater.setFeedURL ).mockImplementationOnce( () => {
			throw new Error( 'Could not get code signature for running application' );
		} );
		vi.spyOn( console, 'warn' ).mockImplementation( () => {} );

		expect( setupDarwinUpdates ).not.toThrow();
		await getHandler( 'checking-for-update' )?.();

		expect( getLastEmittedStatus() ).toEqual( { state: 'checking', currentVersion: '1.8.2' } );
	} );

	it( 'emits a checking state with the current version', async () => {
		setupDarwinUpdates();

		await getHandler( 'checking-for-update' )?.();

		expect( getLastEmittedStatus() ).toEqual( { state: 'checking', currentVersion: '1.8.2' } );
	} );

	it( 'emits downloading, then re-emits with the version the feed reports', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 200,
			ok: true,
			json: async () => ( { version: '1.9.0' } ),
		} as Response );
		setupDarwinUpdates();

		await getHandler( 'update-available' )?.();

		const statuses = getEmittedStatuses();
		expect( statuses ).toContainEqual( {
			state: 'downloading',
			currentVersion: '1.8.2',
			newVersion: null,
		} );
		expect( getLastEmittedStatus() ).toEqual( {
			state: 'downloading',
			currentVersion: '1.8.2',
			newVersion: '1.9.0',
		} );
	} );

	it( 'reads the version out of the Squirrel feed URL on macOS and Windows', async () => {
		global.fetch = vi.fn().mockResolvedValue( {
			status: 200,
			ok: true,
			json: async () => ( {
				url: 'https://appscdn.wordpress.com/downloads/wordpress-com-studio/mac-silicon/v1.9.0/21476/update/studio-arm64-v1.9.0.zip',
			} ),
		} as Response );
		setupDarwinUpdates();

		await getHandler( 'update-available' )?.();

		expect( getLastEmittedStatus() ).toEqual( {
			state: 'downloading',
			currentVersion: '1.8.2',
			newVersion: '1.9.0',
		} );
	} );

	it( 'leaves the new version unnamed when the feed lookup fails', async () => {
		global.fetch = vi.fn().mockRejectedValue( new Error( 'offline' ) );
		setupDarwinUpdates();

		await getHandler( 'update-available' )?.();

		expect( getLastEmittedStatus() ).toEqual( {
			state: 'downloading',
			currentVersion: '1.8.2',
			newVersion: null,
		} );
	} );

	it( 'emits a ready state naming both versions once the download completes', async () => {
		setupDarwinUpdates();

		await getHandler( 'update-downloaded' )?.( {}, 'notes', '1.9.0' );

		expect( getLastEmittedStatus() ).toEqual( {
			state: 'ready',
			currentVersion: '1.8.2',
			newVersion: '1.9.0',
		} );
	} );

	it( 'emits an error state when the updater fails', async () => {
		setupDarwinUpdates();

		await getHandler( 'error' )?.( new Error( 'boom' ) );

		expect( getLastEmittedStatus() ).toEqual( {
			state: 'error',
			currentVersion: '1.8.2',
			reason: 'generic',
		} );
	} );

	it.each( [
		[
			'win32',
			"System.Exception: Couldn't acquire lock, is another instance running",
			undefined,
			'lock',
		],
		[
			'win32',
			'System.Net.WebException: Impossible de résoudre le nom distant',
			undefined,
			'network',
		],
		[ 'win32', 'System.Net.Sockets.SocketException: Verbindungsfehler', undefined, 'network' ],
		[ 'win32', 'Invalid result:\n', undefined, 'no-output' ],
		[ 'win32', 'Invalid result:\n<html>', undefined, null ],
		[ 'win32', 'Unrelated update failure', undefined, null ],
		[ 'darwin', 'The request timed out.', -1001, 'network' ],
		[ 'darwin', 'A server with the specified hostname could not be found.', -1003, 'network' ],
		[ 'darwin', 'Could not connect to the server.', -1004, 'network' ],
		[ 'darwin', 'The network connection was lost.', -1005, 'network' ],
		[ 'darwin', 'The Internet connection appears to be offline.', -1009, 'network' ],
		[ 'darwin', 'The server returned an invalid response.', -1011, null ],
	] )( 'handles %s update errors: %s', async ( platform, message, code, kind ) => {
		vi.useFakeTimers();
		try {
			Object.defineProperty( process, 'platform', { value: platform, configurable: true } );
			setupUpdates();
			await getHandler( 'checking-for-update' )?.();
			const err = Object.assign( new Error( message ), code === undefined ? {} : { code } );
			await getHandler( 'error' )?.( err );

			if ( kind ) {
				expect( Sentry.captureException ).not.toHaveBeenCalled();
				expect( getLastEmittedStatus() ).toEqual(
					kind === 'network'
						? {
								state: 'error',
								currentVersion: '1.8.2',
								reason: 'generic',
								detail: 'Check your internet connection.',
						  }
						: { state: 'idle', currentVersion: '1.8.2' }
				);
			} else {
				expect( Sentry.captureException ).toHaveBeenCalledWith( err );
			}

			vi.mocked( autoUpdater.checkForUpdates ).mockClear();
			await vi.advanceTimersByTimeAsync( AUTO_UPDATE_INTERVAL_MS );
			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledTimes( kind ? 1 : 0 );
		} finally {
			vi.clearAllTimers();
			vi.useRealTimers();
		}
	} );

	it( 'retries a minute after Update.exe prints nothing, then hourly if it happens again', async () => {
		vi.useFakeTimers();
		try {
			Object.defineProperty( process, 'platform', { value: 'win32', configurable: true } );
			setupUpdates();
			await getHandler( 'update-not-available' )?.();
			vi.clearAllTimers();
			vi.mocked( autoUpdater.checkForUpdates ).mockClear();

			await getHandler( 'error' )?.( new Error( 'Invalid result:\n' ) );
			await vi.advanceTimersByTimeAsync( NO_OUTPUT_UPDATE_RETRY_MS );
			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledTimes( 1 );

			await getHandler( 'error' )?.( new Error( 'Invalid result:\n' ) );
			await vi.advanceTimersByTimeAsync( NO_OUTPUT_UPDATE_RETRY_MS );
			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledTimes( 1 );
			await vi.advanceTimersByTimeAsync( AUTO_UPDATE_INTERVAL_MS );
			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledTimes( 2 );
		} finally {
			vi.clearAllTimers();
			vi.useRealTimers();
		}
	} );

	describe( 'on a network that saves data', () => {
		const feedOffers = ( version: string ) =>
			vi.fn().mockResolvedValue( {
				status: 200,
				ok: true,
				json: async () => ( { version } ),
			} as Response );

		async function runAutomaticCheck() {
			// A transient error is what queues the next automatic check outside a packaged build.
			Object.defineProperty( process, 'platform', { value: 'win32', configurable: true } );
			setupUpdates();
			await getHandler( 'error' )?.( new Error( 'Invalid result:\n' ) );
			vi.mocked( autoUpdater.checkForUpdates ).mockClear();
			vi.mocked( sendIpcEventToRenderer ).mockClear();
			await vi.advanceTimersByTimeAsync( AUTO_UPDATE_INTERVAL_MS );
		}

		beforeEach( () => {
			vi.useFakeTimers();
			vi.mocked( isDataSavingNetwork ).mockResolvedValue( true );
		} );

		afterEach( () => {
			vi.mocked( isDataSavingNetwork ).mockResolvedValue( false );
			vi.clearAllTimers();
			vi.useRealTimers();
		} );

		it( 'reports the update without downloading it', async () => {
			global.fetch = feedOffers( '1.9.0' );

			await runAutomaticCheck();

			expect( autoUpdater.checkForUpdates ).not.toHaveBeenCalled();
			expect( getLastEmittedStatus() ).toEqual( {
				state: 'available',
				currentVersion: '1.8.2',
				newVersion: '1.9.0',
			} );
		} );

		it( 'downloads the update when the user asks for it', async () => {
			global.fetch = feedOffers( '1.9.0' );
			await runAutomaticCheck();

			await manualCheckForUpdates();

			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledTimes( 1 );
			await getHandler( 'update-available' )?.();
			expect( getLastEmittedStatus() ).toMatchObject( { state: 'downloading' } );
		} );

		it( 'stays idle when the feed offers nothing', async () => {
			global.fetch = vi.fn().mockResolvedValue( { status: 204, ok: true } as Response );

			await runAutomaticCheck();

			expect( autoUpdater.checkForUpdates ).not.toHaveBeenCalled();
			expect( getLastEmittedStatus() ).toEqual( { state: 'idle', currentVersion: '1.8.2' } );
		} );

		it( 'downloads on the next automatic check once the network stops saving data', async () => {
			global.fetch = feedOffers( '1.9.0' );
			await runAutomaticCheck();
			vi.mocked( isDataSavingNetwork ).mockResolvedValue( false );

			await vi.advanceTimersByTimeAsync( AUTO_UPDATE_INTERVAL_MS );

			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledTimes( 1 );
		} );
	} );

	it( 'leaves updates to the Microsoft Store in Store builds', () => {
		Object.defineProperty( process, 'platform', { value: 'win32', configurable: true } );
		Object.defineProperty( process, 'windowsStore', { value: true, configurable: true } );
		try {
			setupUpdates();

			expect( autoUpdater.setFeedURL ).not.toHaveBeenCalled();
			expect( autoUpdater.on ).not.toHaveBeenCalled();
			expect( autoUpdater.checkForUpdates ).not.toHaveBeenCalled();
		} finally {
			Object.defineProperty( process, 'windowsStore', { value: undefined, configurable: true } );
		}
	} );

	it( 'defers the first Windows update check after a Squirrel install', async () => {
		vi.useFakeTimers();
		const originalArgv = process.argv;
		const originalIsPackaged = app.isPackaged;
		try {
			Object.defineProperty( process, 'platform', { value: 'win32', configurable: true } );
			process.argv = [ ...originalArgv, '--squirrel-firstrun' ];
			Object.defineProperty( app, 'isPackaged', { value: true, configurable: true } );
			vi.stubEnv( 'NODE_ENV', 'production' );
			vi.resetModules();
			const updates = await import( 'src/updates' );

			updates.setupUpdates();

			expect( autoUpdater.checkForUpdates ).not.toHaveBeenCalled();
			expect( updates.getAutoUpdaterState() ).toBe( 'polling' );
			await vi.advanceTimersByTimeAsync( AUTO_UPDATE_INTERVAL_MS );
			expect( autoUpdater.checkForUpdates ).toHaveBeenCalledOnce();
		} finally {
			process.argv = originalArgv;
			Object.defineProperty( app, 'isPackaged', {
				value: originalIsPackaged,
				configurable: true,
			} );
			vi.unstubAllEnvs();
			vi.clearAllTimers();
			vi.useRealTimers();
		}
	} );

	it( 'reports a read-only volume error to the sidebar instead of a dialog', async () => {
		// Not part of the shared electron mock; only this path calls it.
		( app as unknown as { isInApplicationsFolder: () => boolean } ).isInApplicationsFolder = () =>
			true;
		setupDarwinUpdates();

		const err = Object.assign( new Error( 'read-only' ), { code: 8 } );
		await getHandler( 'error' )?.( err );

		await vi.waitFor( () => {
			expect( getLastEmittedStatus() ).toMatchObject( {
				state: 'error',
				reason: 'read-only-volume',
			} );
		} );
		expect( dialog.showMessageBox ).not.toHaveBeenCalled();
	} );

	it( 'retries through the renderer handler after an updater failure and clears the error', async () => {
		setupDarwinUpdates();
		await getHandler( 'error' )?.( new Error( 'Download failed' ) );
		vi.mocked( autoUpdater.checkForUpdates ).mockClear();
		await checkForAppUpdates( {} as IpcMainInvokeEvent );
		expect( autoUpdater.checkForUpdates ).toHaveBeenCalledOnce();
		await getHandler( 'checking-for-update' )?.();
		expect( getLastEmittedStatus() ).toEqual( {
			state: 'checking',
			currentVersion: '1.8.2',
			requested: true,
		} );
	} );

	it( 'reports an existing check when the user manually checks again without starting another', async () => {
		setupDarwinUpdates();
		await getHandler( 'checking-for-update' )?.();
		vi.mocked( sendIpcEventToRenderer ).mockClear();
		vi.mocked( autoUpdater.checkForUpdates ).mockClear();

		await manualCheckForUpdates();

		expect( getLastEmittedStatus() ).toEqual( {
			state: 'checking',
			currentVersion: '1.8.2',
			requested: true,
		} );
		expect( autoUpdater.checkForUpdates ).not.toHaveBeenCalled();
	} );

	it( 'queries the nightly feed for the version after switching channels', async () => {
		const fetchMock = vi.fn().mockResolvedValue( {
			status: 200,
			ok: true,
			json: async () => ( { version: '1.9.0-dev.1' } ),
		} as Response );
		global.fetch = fetchMock;
		setupDarwinUpdates();
		switchToNightlyAndUpdate();

		await getHandler( 'update-available' )?.();

		expect( String( fetchMock.mock.calls.at( -1 )?.[ 0 ] ) ).toContain( 'channel=nightly' );
	} );

	it( 'still reports status when a manual check runs mid-download', async () => {
		setupDarwinUpdates();
		await getHandler( 'update-available' )?.();
		vi.mocked( sendIpcEventToRenderer ).mockClear();

		await manualCheckForUpdates();

		expect( getLastEmittedStatus() ).toMatchObject( { state: 'downloading' } );
		expect( dialog.showMessageBox ).not.toHaveBeenCalled();
	} );

	it( 'still reports status when a manual check runs while ready to restart', async () => {
		setupDarwinUpdates();
		await getHandler( 'update-downloaded' )?.( {}, 'notes', '1.9.0' );
		vi.mocked( sendIpcEventToRenderer ).mockClear();

		await manualCheckForUpdates();

		expect( getLastEmittedStatus() ).toMatchObject( { state: 'ready', newVersion: '1.9.0' } );
		expect( dialog.showMessageBox ).not.toHaveBeenCalled();
	} );

	it( 'flags manual re-emissions so a dismissed card comes back', async () => {
		setupDarwinUpdates();
		await getHandler( 'update-downloaded' )?.( {}, 'notes', '1.9.0' );
		vi.mocked( sendIpcEventToRenderer ).mockClear();

		await manualCheckForUpdates();

		expect( getLastEmittedStatus() ).toMatchObject( { state: 'ready', requested: true } );
	} );

	it( 'does not flag automatic emissions as requested', async () => {
		setupDarwinUpdates();

		await getHandler( 'update-downloaded' )?.( {}, 'notes', '1.9.0' );

		expect( getLastEmittedStatus()?.requested ).toBeUndefined();
	} );
} );
