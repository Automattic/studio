import { readAuthToken } from '@studio/common/lib/auth-token';
import { readConfig } from '@studio/common/lib/config/store';
import { getRemoteSites } from '@studio/common/lib/remote-sites';
import { RemoteSiteError } from '@studio/providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { reportSyncActivity } from 'cli/lib/sync-activity';
import { backupRemoteSite, fetchSyncableSites, wpcomSites } from 'cli/lib/sync-api';
import { pickSyncSite } from 'cli/lib/sync-site-picker';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { LoggerError } from 'cli/logger';
import { runCommand as runPull } from '../pull';
import { runCommand as runBackupPull } from '../pull-archive';
import { runCommand as runPush } from '../push';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { SyncSite } from '@studio/common/types/sync';

vi.mock( '@studio/common/lib/auth-token', async ( importActual ) => ( {
	...( await importActual< typeof import('@studio/common/lib/auth-token') >() ),
	readAuthToken: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/config/store', () => {
	const config = () => ( {
		sites: [ { id: 'site-1', name: 'Private title', path: '/test/site', tracksId: siteTracksId } ],
		snapshots: [],
	} );
	return {
		readConfig: vi.fn( async () => config() ),
		updateConfig: vi.fn( async ( update: ( config: object ) => unknown ) => update( config() ) ),
	};
} );
vi.mock( '@studio/common/lib/remote-sites' );
vi.mock( '@studio/common/lib/deploy-ignore', () => ( {
	createDeployIgnoreFilter: vi.fn().mockResolvedValue( { ignores: vi.fn() } ),
} ) );
vi.mock( 'cli/lib/cli-config/sites', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/cli-config/sites') >() ),
	getSiteByFolder: vi.fn(),
} ) );
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/sqlite-integration' );
vi.mock( 'cli/lib/snapshots', () => ( {
	getSnapshotsFromConfig: vi.fn().mockResolvedValue( [] ),
} ) );
vi.mock( 'cli/lib/sync-api', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/sync-api') >() ),
	fetchSyncableSites: vi.fn(),
	backupRemoteSite: vi.fn(),
	wpcomSites: { pull: { openExporter: vi.fn() } },
} ) );
vi.mock( 'cli/lib/sync-activity' );
vi.mock( 'cli/lib/sync-site-picker', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/sync-site-picker') >() ),
	pickSyncSite: vi.fn(),
} ) );
vi.mock( 'cli/lib/preview-sites', () => ( {
	wpcomPreviews: { list: vi.fn().mockResolvedValue( [] ) },
} ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );

const testSite: ConfigSite = {
	id: 'site-1',
	name: 'Test Site',
	path: '/test/site',
	port: 8080,
	phpVersion: '8.0',
	adminUsername: 'admin',
	adminPassword: 'password123',
};

const remoteSite = {
	id: 42,
	localSiteId: 'site-1',
	name: 'Live Site',
	url: 'https://live.example.com',
	isStaging: false,
	isPressable: true,
	environmentType: 'production',
	syncSupport: 'syncable',
	lastPullTimestamp: null,
	lastPushTimestamp: null,
} as SyncSite;

beforeEach( () => {
	vi.clearAllMocks();
	vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'token' } as never );
	vi.mocked( getRemoteSites ).mockResolvedValue( [] );
	vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
	vi.mocked( fetchSyncableSites ).mockResolvedValue( [ remoteSite ] );
	vi.mocked( pickSyncSite ).mockResolvedValue( remoteSite );
} );

const siteTracksId = '6ad36785-267a-4e6d-b036-0a7460c76497';
afterEach( () => vi.restoreAllMocks() );

describe( 'CLI: studio pull Tracks events', () => {
	it( "records a failure with the site's sync type and a classified reason, and tells the app", async () => {
		vi.mocked( wpcomSites.pull!.openExporter ).mockRejectedValue(
			new RemoteSiteError( 'Failed to enable the export', 'remote_backup' )
		);

		await expect( runPull( testSite.path, String( remoteSite.id ) ) ).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_PULL,
			expect.objectContaining( {
				success: false,
				sync_type: 'pressable',
				site_kind: 'site',
				pull_engine: 'reprint',
				failure_reason: 'remote_backup',
				time_ms: expect.any( Number ),
				// Proves `getTracksOrigin()` was spread in.
				channel: 'studio-cli',
			} )
		);
		expect( vi.mocked( reportSyncActivity ).mock.calls.at( -1 ) ).toEqual( [
			testSite.id,
			expect.objectContaining( { kind: 'error', direction: 'pull', localChangesApplied: false } ),
		] );
	} );

	it( 'records nothing when the user backs out of the site picker', async () => {
		vi.mocked( fetchSyncableSites ).mockResolvedValue( [ remoteSite, { ...remoteSite, id: 43 } ] );
		vi.mocked( pickSyncSite ).mockResolvedValue( undefined as never );
		process.stdin.isTTY = true;

		try {
			await runPull( testSite.path );
		} finally {
			process.stdin.isTTY = false;
		}

		expect( recordTracksEvent ).not.toHaveBeenCalled();
	} );
} );

describe( 'CLI: studio pull Tracks events (Jetpack Backup engine)', () => {
	it( "records a failure with the site's sync type and a classified reason", async () => {
		vi.mocked( backupRemoteSite ).mockRejectedValue(
			new LoggerError( 'Remote backup failed', undefined, 'remote_backup' )
		);

		await expect(
			runBackupPull( testSite.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_PULL,
			expect.objectContaining( {
				success: false,
				sync_type: 'pressable',
				pull_engine: 'backup',
				failure_reason: 'remote_backup',
				time_ms: expect.any( Number ),
				// Proves `getTracksOrigin()` was spread in.
				channel: 'studio-cli',
			} )
		);
	} );

	it( 'records nothing when the user backs out of the site picker', async () => {
		vi.mocked( pickSyncSite ).mockResolvedValue( undefined as never );

		await runBackupPull( testSite.path, [ 'all' ] );

		expect( recordTracksEvent ).not.toHaveBeenCalled();
	} );

	// The remote steps in `sync-api` tag their own failures. Without those codes a
	// remote failure inherited the emitter's fallback and was misreported as a
	// local import that never ran.
	it( 'attributes a remote-side failure to the remote step, not the local import', async () => {
		vi.mocked( fetchSyncableSites ).mockRejectedValue(
			new LoggerError( 'Failed to fetch WordPress.com sites', undefined, 'site_fetch' )
		);

		await expect(
			runBackupPull( testSite.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_PULL,
			expect.objectContaining( { success: false, failure_reason: 'site_fetch' } )
		);
	} );

	it( 'attributes a backup-initiation failure to the remote backup', async () => {
		vi.mocked( backupRemoteSite ).mockRejectedValue(
			new LoggerError( 'Failed to initiate backup', undefined, 'remote_backup' )
		);

		await expect(
			runBackupPull( testSite.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_PULL,
			expect.objectContaining( { success: false, failure_reason: 'remote_backup' } )
		);
	} );
} );

describe( 'CLI: studio push Tracks events', () => {
	it( 'records nothing when the user backs out of the site picker', async () => {
		vi.mocked( pickSyncSite ).mockResolvedValue( undefined as never );

		await runPush( testSite.path, [ 'all' ] );

		expect( recordTracksEvent ).not.toHaveBeenCalled();
	} );

	it( "records a failure with the site's sync type and a classified reason", async () => {
		await expect( runPush( testSite.path, [ 'all' ], String( remoteSite.id ) ) ).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_PUSH,
			expect.objectContaining( {
				success: false,
				sync_type: 'pressable',
				time_ms: expect.any( Number ),
				channel: 'studio-cli',
				site_id: siteTracksId,
			} )
		);
	} );

	// These run before a remote site is known, so they'd escape an emitter placed
	// only around the transfer itself.
	it( 'records setup failures that happen before a remote site is picked', async () => {
		vi.mocked( getSiteByFolder ).mockRejectedValue(
			new Error( 'The specified directory is not added to Studio.' )
		);

		await expect( runPush( '/not/a/studio/site', [ 'all' ] ) ).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_PUSH,
			expect.objectContaining( { success: false, sync_type: 'unknown', channel: 'studio-cli' } )
		);
		expect( vi.mocked( recordTracksEvent ).mock.calls[ 0 ][ 1 ] ).not.toHaveProperty( 'site_id' );
	} );
} );

it( 'keeps a failed push and its event when the site ID cannot be read', async () => {
	vi.mocked( readConfig ).mockRejectedValueOnce( new Error( 'Storage unavailable' ) );
	await expect( runPush( testSite.path, [ 'all' ], String( remoteSite.id ) ) ).rejects.toThrow();
	expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
		TRACKS_EVENTS.SYNC_PUSH,
		expect.objectContaining( { success: false } )
	);
	expect( vi.mocked( recordTracksEvent ).mock.calls[ 0 ][ 1 ] ).not.toHaveProperty( 'site_id' );
} );
