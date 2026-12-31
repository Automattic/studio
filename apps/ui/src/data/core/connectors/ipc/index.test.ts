import { isSyncCancelledError } from '@studio/common/lib/sync/cancel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIpcConnector } from './index';

describe( 'createIpcConnector message search', () => {
	afterEach( () => vi.unstubAllGlobals() );

	it( 'forwards cancellation to the matching desktop search', async () => {
		let finish!: ( value: [] ) => void;
		const searchAiSessionMessages = vi.fn(
			( _query: string, _ids: string[], _requestId: string ) =>
				new Promise< [] >( ( resolve ) => ( finish = resolve ) )
		);
		const cancelAiSessionMessageSearch = vi.fn().mockResolvedValue( undefined );
		vi.stubGlobal( 'ipcApi', { searchAiSessionMessages, cancelAiSessionMessageSearch } );
		vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );
		const controller = new AbortController();
		const search = createIpcConnector().searchMessages( 'wool', [ 'chat' ], controller.signal );
		const requestId = searchAiSessionMessages.mock.calls[ 0 ][ 2 ];
		controller.abort();
		expect( cancelAiSessionMessageSearch ).toHaveBeenCalledExactlyOnceWith( requestId );
		finish( [] );
		await search;
	} );
} );

// Guards the renderer ↔ main IPC call shape: `exportSite` must be invoked as
// ( siteId, destinationPath, options ) to match the main-process handler in
// apps/studio/src/modules/import-export/lib/ipc-handlers.ts.
describe( 'createIpcConnector exports', () => {
	const exportSite = vi.fn().mockResolvedValue( undefined );
	const showSaveAsDialog = vi.fn();
	const getSiteDetails = vi
		.fn()
		.mockResolvedValue( [ { id: 'site-1', name: 'Demo Site', phpVersion: '8.4' } ] );

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'ipcApi', { exportSite, showSaveAsDialog, getSiteDetails } );
		vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'exports the full site through the main-process handler signature', async () => {
		showSaveAsDialog.mockResolvedValue( '/tmp/demo-backup.zip' );

		const onStarted = vi.fn();
		const result = await createIpcConnector().exportFullSite( 'site-1', { onStarted } );

		expect( exportSite ).toHaveBeenCalledWith( 'site-1', '/tmp/demo-backup.zip', {
			mode: 'full',
			showItemInFolder: true,
			showNotification: true,
		} );
		expect( onStarted ).toHaveBeenCalledOnce();
		expect( onStarted.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			exportSite.mock.invocationCallOrder[ 0 ]
		);
		expect( result ).toBe( '/tmp/demo-backup.zip' );
	} );

	it( 'exports the database with the db mode', async () => {
		showSaveAsDialog.mockResolvedValue( '/tmp/demo-backup.sql' );

		const result = await createIpcConnector().exportDatabase( 'site-1' );

		expect( exportSite ).toHaveBeenCalledWith( 'site-1', '/tmp/demo-backup.sql', {
			mode: 'db',
			showItemInFolder: true,
			showNotification: true,
		} );
		expect( result ).toBe( '/tmp/demo-backup.sql' );
	} );

	it( 'skips the export when the save dialog is cancelled', async () => {
		showSaveAsDialog.mockResolvedValue( undefined );

		const onStarted = vi.fn();
		const result = await createIpcConnector().exportFullSite( 'site-1', { onStarted } );

		expect( onStarted ).not.toHaveBeenCalled();
		expect( exportSite ).not.toHaveBeenCalled();
		expect( result ).toBeNull();
	} );
} );

describe( 'createIpcConnector openSiteInEditor', () => {
	const getSiteDetails = vi
		.fn()
		.mockResolvedValue( [ { id: 'site-1', name: 'Demo', path: '/Users/x/Studio/demo' } ] );
	const getUserPreferences = vi.fn().mockResolvedValue( { editor: 'vscode' } );
	const openAppAtPath = vi.fn();
	const recordAnalyticsEvent = vi.fn().mockResolvedValue( undefined );

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'ipcApi', {
			getSiteDetails,
			getUserPreferences,
			openAppAtPath,
			recordAnalyticsEvent,
		} );
		vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'launches the editor at the site path', async () => {
		await createIpcConnector().openSiteInEditor( 'site-1' );

		expect( openAppAtPath ).toHaveBeenCalledWith( 'vscode', '/Users/x/Studio/demo' );
	} );

	it( 'does not launch when no editor is configured', async () => {
		getUserPreferences.mockResolvedValueOnce( { editor: null } );

		await expect( createIpcConnector().openSiteInEditor( 'site-1' ) ).rejects.toThrow();

		expect( openAppAtPath ).not.toHaveBeenCalled();
	} );
} );

describe( 'createIpcConnector Connect contracts', () => {
	const createSite = vi.fn();
	const getSiteDetails = vi.fn();
	const pullSite = vi.fn();
	const pushSite = vi.fn();
	const subscribe = vi.fn();
	const unsubscribe = vi.fn();

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'ipcApi', {
			createSite,
			getSiteDetails,
			pullSite,
			pushSite,
		} );
		vi.stubGlobal( 'ipcListener', { subscribe } );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'creates the local shell without starting it', async () => {
		createSite.mockResolvedValue( { id: 'site-1' } );

		await createIpcConnector().createSite( {
			name: 'Remote site',
			path: '/sites/remote-site',
			skipStart: true,
		} );

		expect( createSite ).toHaveBeenCalledWith(
			'/sites/remote-site',
			expect.objectContaining( { siteName: 'Remote site', noStart: true } )
		);
	} );

	// The main process reports a user cancel as a result rather than rejecting, so
	// Electron doesn't log it as a handler error in the log we point users at when
	// a sync fails. The connector turns it back into an error for the caller.
	it.each( [ 'pullSite', 'pushSite' ] as const )(
		'raises a cancel reported by %s as a cancelled error',
		async ( method ) => {
			( method === 'pullSite' ? pullSite : pushSite ).mockResolvedValue( {
				cancelled: true,
			} );

			await expect( createIpcConnector()[ method ]( 'wpcom', 'site-1', 42 ) ).rejects.toSatisfy(
				isSyncCancelledError
			);
		}
	);

	it( 'relays the sync activity the CLI publishes', () => {
		const listener = vi.fn();
		subscribe.mockImplementation( ( channel, relay ) => {
			expect( channel ).toBe( 'sync-activity' );
			relay( {}, { siteId: 'site-1', activity: { kind: 'success', direction: 'push' } } );
			return unsubscribe;
		} );

		createIpcConnector().onSyncActivity( listener );

		expect( listener ).toHaveBeenCalledWith( {
			siteId: 'site-1',
			activity: { kind: 'success', direction: 'push' },
		} );
	} );
} );

// `window.ipcApi` is untyped, so only a test catches a drifting method name or
// argument order here. The relative path is shared with the local server.
describe( 'createIpcConnector debug log', () => {
	const getAbsolutePathFromSite = vi.fn();
	const openLocalPath = vi.fn();

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'ipcApi', { getAbsolutePathFromSite, openLocalPath } );
		vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'resolves the log through main, then opens what it resolved', async () => {
		getAbsolutePathFromSite.mockResolvedValue( '/sites/demo/wp-content/debug.log' );

		await expect( createIpcConnector().siteDebugLogExists( 'site-1' ) ).resolves.toBe( true );
		expect( getAbsolutePathFromSite ).toHaveBeenCalledWith( 'site-1', 'wp-content/debug.log' );

		await createIpcConnector().openSiteDebugLog( 'site-1' );
		expect( openLocalPath ).toHaveBeenCalledWith( '/sites/demo/wp-content/debug.log' );
	} );

	it( 'reports no log, and opens nothing, when main resolves null', async () => {
		getAbsolutePathFromSite.mockResolvedValue( null );

		await expect( createIpcConnector().siteDebugLogExists( 'site-1' ) ).resolves.toBe( false );
		await expect( createIpcConnector().openSiteDebugLog( 'site-1' ) ).rejects.toThrow();
		expect( openLocalPath ).not.toHaveBeenCalled();
	} );
} );

describe( 'createIpcConnector errors', () => {
	const startServer = vi.fn();

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'ipcApi', { startServer } );
		vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'keeps only the CLI’s own message from a failed command', async () => {
		startServer.mockRejectedValue(
			new Error(
				"Error invoking remote method 'startServer': CliCommandError: [Last error message] The site could not start.\n  [Base message] Failed to start site\n  [stderr] diagnostic output\n  [Exit code] 1"
			)
		);
		await expect( createIpcConnector().startSite( 'site-1' ) ).rejects.toThrow(
			/^The site could not start\.$/
		);

		startServer.mockRejectedValue(
			new Error(
				"Error invoking remote method 'startServer': CliCommandError: [Base message] Failed to start site\n  [Exit code] 1"
			)
		);
		await expect( createIpcConnector().startSite( 'site-1' ) ).rejects.toThrow( /^$/ );
	} );

	it( 'shows the source picker error without the IPC envelope', async () => {
		const showOpenFolderDialog = vi
			.fn()
			.mockRejectedValue(
				new Error(
					"Error invoking remote method 'showOpenFolderDialog': Error: This ZIP could not be read."
				)
			);
		vi.stubGlobal( 'ipcApi', { showOpenFolderDialog } );
		await expect(
			createIpcConnector().selectSiteFolder( '', { allowSiteFiles: true } )
		).rejects.toThrow( /^This ZIP could not be read\.$/ );
	} );

	it( 'shows why a channel didn’t open without the IPC envelope', async () => {
		const createAiSession = vi
			.fn()
			.mockRejectedValue(
				new Error(
					"Error invoking remote method 'createAiSession': Error: That channel is no longer available."
				)
			);
		vi.stubGlobal( 'ipcApi', { createAiSession } );
		await expect(
			createIpcConnector().createSession( undefined, undefined, '2', true )
		).rejects.toThrow( /^That channel is no longer available\.$/ );
	} );

	it( 'shows why a skill was not saved without the IPC envelope', async () => {
		const createSkill = vi
			.fn()
			.mockRejectedValue(
				new Error(
					"Error invoking remote method 'createSkill': Error: A skill named “lookbook-post” already exists."
				)
			);
		vi.stubGlobal( 'ipcApi', { createSkill } );
		await expect(
			createIpcConnector().createSkill( null, {
				name: 'Lookbook post',
				description: 'Lay out a post.',
				instructions: 'Steps.',
			} )
		).rejects.toThrow( /^A skill named “lookbook-post” already exists\.$/ );
	} );
} );
