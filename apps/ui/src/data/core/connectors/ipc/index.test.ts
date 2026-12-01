import { isSyncCancelledError } from '@studio/common/lib/sync/cancel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIpcConnector } from './index';
import type { SiteDetails } from '@/data/core';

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
			showErrorModal: false,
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
			showErrorModal: false,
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

describe( 'createIpcConnector capabilities', () => {
	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'offers Settings > Phone only when the app runs with remote mode turned on', () => {
		vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );

		vi.stubGlobal( 'ipcApi', { remoteModeEnabled: false } );
		expect( createIpcConnector().capabilities.phoneAccess ).toBe( false );

		vi.stubGlobal( 'ipcApi', { remoteModeEnabled: true } );
		expect( createIpcConnector().capabilities.phoneAccess ).toBe( true );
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

	it( 'records an open-in-editor event and launches the editor at the site path', async () => {
		await createIpcConnector().openSiteInEditor( 'site-1' );

		expect( recordAnalyticsEvent ).toHaveBeenCalledWith( 'studio_site_open_in_editor', {
			editor: 'vscode',
		} );
		expect( openAppAtPath ).toHaveBeenCalledWith( 'vscode', '/Users/x/Studio/demo' );
	} );

	it( 'does not record or launch when no editor is configured', async () => {
		getUserPreferences.mockResolvedValueOnce( { editor: null } );

		await expect( createIpcConnector().openSiteInEditor( 'site-1' ) ).rejects.toThrow();

		expect( recordAnalyticsEvent ).not.toHaveBeenCalled();
		expect( openAppAtPath ).not.toHaveBeenCalled();
	} );
} );

describe( 'createIpcConnector Connect contracts', () => {
	const createSite = vi.fn();
	const listAccountSites = vi.fn();
	const generateNumberedNameFromList = vi.fn();
	const getSiteDetails = vi.fn();
	const getRemoteSites = vi.fn();
	const pullSite = vi.fn();
	const pushSite = vi.fn();
	const subscribe = vi.fn();
	const unsubscribe = vi.fn();

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'ipcApi', {
			createSite,
			listAccountSites,
			generateNumberedNameFromList,
			getSiteDetails,
			getRemoteSites,
			pullSite,
			pushSite,
		} );
		vi.stubGlobal( 'ipcListener', { subscribe } );
	} );

	it( 'reads and saves visibility through Electron', async () => {
		const details = { visibility: 'coming-soon', url: 'https://example.blog' };
		const getSiteVisibility = vi.fn();
		const setSiteVisibility = vi.fn();
		vi.stubGlobal( 'ipcApi', { getSiteVisibility, setSiteVisibility } );
		getSiteVisibility.mockResolvedValue( details );
		setSiteVisibility.mockResolvedValue( details );
		const connector = createIpcConnector();
		await expect( connector.getSiteVisibility( 'wpcom', 42 ) ).resolves.toEqual( details );
		await expect( connector.setSiteVisibility( 'wpcom', 42, 'coming-soon' ) ).resolves.toEqual(
			details
		);
		expect( getSiteVisibility ).toHaveBeenCalledWith( 'wpcom', 42 );
		expect( setSiteVisibility ).toHaveBeenCalledWith( 'wpcom', 42, 'coming-soon' );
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

	it( 'uses explicit IPC calls for all remote sites and all local connections', async () => {
		getRemoteSites.mockResolvedValue( [ { id: 1 } ] );
		listAccountSites.mockResolvedValue( [ { id: 2 } ] );
		const connector = createIpcConnector();

		await expect( connector.getRemoteSites( 'wpcom' ) ).resolves.toEqual( [ { id: 1 } ] );
		await expect( connector.listAccountSites( 'spacefast' ) ).resolves.toEqual( [ { id: 2 } ] );

		expect( getRemoteSites ).toHaveBeenCalledWith( 'wpcom', undefined );
		expect( listAccountSites ).toHaveBeenCalledWith( 'spacefast' );
	} );

	it( 'generates a numbered name in one IPC call', async () => {
		generateNumberedNameFromList.mockReturnValue( 'Remote Site 3' );
		const sites = [
			{ id: '1', name: 'Remote Site' },
			{ id: '2', name: 'Remote Site 2' },
		] as SiteDetails[];

		await expect(
			createIpcConnector().generateNumberedSiteName( 'Remote Site', sites )
		).resolves.toBe( 'Remote Site 3' );

		expect( generateNumberedNameFromList ).toHaveBeenCalledWith( 'Remote Site', sites );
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

it( 'passes the telemetry site lookup separately and tolerates recorder failures', async () => {
	const recordAnalyticsEvent = vi.fn().mockResolvedValue( undefined );
	vi.stubGlobal( 'ipcApi', { recordAnalyticsEvent } );
	vi.stubGlobal( 'ipcListener', { subscribe: vi.fn() } );
	try {
		const connector = createIpcConnector();
		await connector.trackEvent( 'studio_sync_push', { success: true }, 'operational-id' );
		expect( recordAnalyticsEvent ).toHaveBeenCalledWith(
			'studio_sync_push',
			{ success: true },
			'operational-id'
		);
		recordAnalyticsEvent.mockRejectedValueOnce( new Error( 'Recorder unavailable' ) );
		await expect(
			connector.trackEvent( 'studio_sync_push', { success: false }, 'operational-id' )
		).resolves.toBeUndefined();
	} finally {
		vi.unstubAllGlobals();
	}
} );

it( 'reads local publishing changes through the desktop bridge', async () => {
	const getSitePublishStatus = vi.fn().mockResolvedValue( { localChanged: true } );
	vi.stubGlobal( 'ipcApi', { getSitePublishStatus } );
	try {
		await expect( createIpcConnector().getSitePublishStatus( 'local', 42 ) ).resolves.toEqual( {
			localChanged: true,
		} );
		expect( getSitePublishStatus ).toHaveBeenCalledWith( 'local', 42, undefined );
	} finally {
		vi.unstubAllGlobals();
	}
} );
