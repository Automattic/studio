import { vi } from 'vitest';
import { clearSiteLatestCliPid, getSiteByFolder } from 'cli/lib/cli-config/sites';
import {
	connectToDaemon,
	disconnectFromDaemon,
	killDaemonAndChildren,
	listProcesses,
} from 'cli/lib/daemon-client';
import { stopProxyIfNoSitesNeedIt } from 'cli/lib/site-utils';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { ProcessDescription } from 'cli/lib/types/process-manager-ipc';
import {
	getRunningSiteCount,
	isServerRunning,
	stopWordPressServer,
} from 'cli/lib/wordpress-server-manager';
import { Mode, runCommand } from '../stop';
import type { ConfigSite } from '@studio/common/lib/config/schema';

let config: { sites: ConfigSite[] };

vi.mock( '@studio/common/lib/config/store', () => ( {
	readConfig: vi.fn( async () => config ),
	updateConfig: vi.fn( async ( update: ( value: typeof config ) => void ) => update( config ) ),
} ) );
vi.mock( 'cli/lib/cli-config/sites', async () => {
	const actual = await vi.importActual( 'cli/lib/cli-config/sites' );
	return {
		...actual,
		getSiteByFolder: vi.fn(),
		clearSiteLatestCliPid: vi.fn(),
	};
} );
vi.mock( 'cli/lib/daemon-client' );
// Run the command body directly: these suites cover the command, not the
// operation guard (lib/tests/site-operations.test.ts does that). Spreading the real module keeps
// any other export real rather than silently stubbing it.
vi.mock( 'cli/lib/site-operations', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/site-operations') >() ),
	withSiteOperation: ( _folder: string, _kind: string, fn: () => unknown ) => fn(),
} ) );
vi.mock( 'cli/lib/site-utils' );
vi.mock( 'cli/lib/tracks' );
vi.mock( 'cli/lib/wordpress-server-manager', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/wordpress-server-manager') >() ),
	getRunningSiteCount: vi.fn(),
	isServerRunning: vi.fn(),
	stopWordPressServer: vi.fn(),
} ) );

describe( 'CLI: studio site stop', () => {
	// Simple test data
	const testSite: ConfigSite = {
		id: 'site-1',
		name: 'Test Site',
		path: '/test/site',
		port: 8080,
		phpVersion: '8.0',
		adminUsername: 'admin',
		adminPassword: 'password123',
	};

	const testProcessDescription: ProcessDescription = {
		name: 'studio-site-site-1',
		pmId: 0,
		pid: 12345,
		status: 'online',
	};

	beforeEach( () => {
		vi.clearAllMocks();

		vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( stopWordPressServer ).mockResolvedValue( undefined );
		vi.mocked( clearSiteLatestCliPid ).mockResolvedValue( undefined );
		vi.mocked( stopProxyIfNoSitesNeedIt ).mockResolvedValue( undefined );
		vi.mocked( killDaemonAndChildren ).mockResolvedValue( undefined );
		vi.mocked( getRunningSiteCount ).mockResolvedValue( 0 );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
	} );

	describe( 'Error Cases', () => {
		it( 'should throw when WordPress server stop fails', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
			vi.mocked( stopWordPressServer ).mockRejectedValue( new Error( 'Server stop failed' ) );

			await expect( runCommand( Mode.STOP_SINGLE_SITE, '/test/site' ) ).rejects.toThrow(
				'Failed to stop WordPress server'
			);
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );

	describe( 'Success Cases', () => {
		it( 'should skip stop if server is not running', async () => {
			await runCommand( Mode.STOP_SINGLE_SITE, '/test/site' );

			expect( stopWordPressServer ).not.toHaveBeenCalled();
			expect( clearSiteLatestCliPid ).not.toHaveBeenCalled();
			expect( stopProxyIfNoSitesNeedIt ).not.toHaveBeenCalled();
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );
} );

describe( 'CLI: studio site stop --all', () => {
	const testSites: ConfigSite[] = [
		{
			id: 'site-1',
			name: 'Test Site 1',
			path: '/test/site1',
			port: 8080,
			phpVersion: '8.0',
			adminUsername: 'admin',
			adminPassword: 'password123',
			latestCliPid: 100,
		},
		{
			id: 'site-2',
			name: 'Test Site 2',
			path: '/test/site2',
			port: 8081,
			phpVersion: '8.1',
			adminUsername: 'admin',
			adminPassword: 'password456',
			latestCliPid: 100,
		},
		{
			id: 'site-3',
			name: 'Test Site 3',
			path: '/test/site3',
			port: 8082,
			phpVersion: '8.3',
			adminUsername: 'admin',
			adminPassword: 'password789',
			latestCliPid: 100,
		},
	];

	const online = ( siteId: string ): ProcessDescription => ( {
		name: 'studio-site-' + siteId,
		pmId: 0,
		pid: 12345,
		status: 'online',
	} );

	beforeEach( () => {
		vi.clearAllMocks();

		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( listProcesses ).mockResolvedValue( [] );
		vi.mocked( killDaemonAndChildren ).mockResolvedValue( undefined );
		vi.mocked( clearSiteLatestCliPid ).mockResolvedValue( undefined );
		vi.mocked( getRunningSiteCount ).mockResolvedValue( 0 );
		config = { sites: structuredClone( testSites ) };
	} );

	afterEach( () => {
		vi.restoreAllMocks();
	} );

	const latestCliPids = () => config.sites.map( ( site ) => site.latestCliPid );

	describe( 'Success Cases', () => {
		it( 'skips the lookup for an empty account', async () => {
			config.sites = [];

			await runCommand( Mode.STOP_ALL_SITES, undefined );

			expect( listProcesses ).not.toHaveBeenCalled();
			expect( killDaemonAndChildren ).toHaveBeenCalledTimes( 1 );
		} );

		it( 'should kill daemon even if no sites are running', async () => {
			await runCommand( Mode.STOP_ALL_SITES, undefined );

			expect( connectToDaemon ).toHaveBeenCalled();
			expect( listProcesses ).toHaveBeenCalledTimes( 1 );
			expect( killDaemonAndChildren ).toHaveBeenCalledTimes( 1 );
			expect( latestCliPids() ).toEqual( [ 100, 100, 100 ] );
			expect( recordTracksEvent ).not.toHaveBeenCalled();
		} );

		it( 'should stop all running sites with one process list', async () => {
			vi.mocked( listProcesses ).mockResolvedValue(
				testSites.map( ( site ) => online( site.id ) )
			);

			await runCommand( Mode.STOP_ALL_SITES, undefined );

			expect( listProcesses ).toHaveBeenCalledTimes( 1 );
			expect( isServerRunning ).not.toHaveBeenCalled();
			expect( killDaemonAndChildren ).toHaveBeenCalledTimes( 1 );
			expect( latestCliPids() ).toEqual( [ undefined, undefined, undefined ] );
		} );

		it( 'counts only online configured sites, including ones with a stale PID', async () => {
			vi.mocked( listProcesses ).mockResolvedValue( [
				online( 'site-1' ),
				{ name: 'studio-site-site-2', pmId: 2, status: 'stopped' },
				online( 'site-3' ),
				online( 'unconfigured' ),
				{ ...online( 'site-2' ), name: 'proxy' },
			] );

			await runCommand( Mode.STOP_ALL_SITES, undefined );

			expect( latestCliPids() ).toEqual( [ undefined, 100, undefined ] );
			expect( vi.mocked( recordTracksEvent ).mock.calls ).toEqual( [
				[ TRACKS_EVENTS.SITE_STOP, { running_site_count: 1 } ],
				[ TRACKS_EVENTS.SITE_STOP, { running_site_count: 0 } ],
			] );
		} );

		it( 'checks sites individually when the first daemon request fails', async () => {
			vi.mocked( listProcesses ).mockRejectedValueOnce( new Error( 'Connection lost' ) );
			vi.mocked( isServerRunning ).mockResolvedValueOnce( online( 'site-1' ) );

			await runCommand( Mode.STOP_ALL_SITES, undefined );

			expect( isServerRunning ).toHaveBeenCalledTimes( 3 );
			expect( killDaemonAndChildren ).toHaveBeenCalledTimes( 1 );
			expect( latestCliPids() ).toEqual( [ undefined, 100, 100 ] );
		} );
	} );
} );
