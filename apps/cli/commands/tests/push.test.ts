import { once } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readFreshProviderConfig } from '@studio/common/lib/provider-config';
import { getRemoteSites, recordRemoteSitePublish } from '@studio/common/lib/remote-sites';
import {
	LiveChangedError,
	RemoteSiteError,
	type PushContent,
	type PushStatus,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { getExporter } from 'cli/lib/import-export/export/export-manager';
import { getSiteVersion } from 'cli/lib/site-versions';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { exportStaticContent } from 'cli/lib/static-content';
import { exitOnCancel, onCancel, reportSyncActivity } from 'cli/lib/sync-activity';
import { fetchSyncableSites } from 'cli/lib/sync-api';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { Logger } from 'cli/logger';
import { commandHandler, runCommand } from '../push';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { Snapshot } from '@studio/common/types/snapshot';
import type { SyncOption, SyncSite } from '@studio/common/types/sync';
import type { Readable } from 'stream';

vi.mock( '@studio/common/lib/auth-token', async ( importActual ) => ( {
	...( await importActual< typeof import('@studio/common/lib/auth-token') >() ),
	readAuthToken: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/config/store', () => {
	const config = () => ( {
		sites: [ { id: 'site-1', name: 'Private title', path: '/test/site' } ],
		snapshots: [],
	} );
	return {
		readConfig: vi.fn( async () => config() ),
		updateConfig: vi.fn( async ( update: ( config: object ) => unknown ) => update( config() ) ),
	};
} );
vi.mock( '@studio/common/lib/remote-sites' );
vi.mock( '@studio/common/lib/provider-config', async ( importActual ) => ( {
	...( await importActual< typeof import('@studio/common/lib/provider-config') >() ),
	readFreshProviderConfig: vi.fn(),
} ) );
vi.mock( 'cli/lib/static-content' );
vi.mock( '@studio/common/lib/deploy-ignore' );
vi.mock( 'cli/lib/cli-config/sites', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/cli-config/sites') >() ),
	getSiteByFolder: vi.fn(),
} ) );
vi.mock( 'cli/lib/import-export/export/export-manager' );
vi.mock( 'cli/lib/site-operations', () => ( {
	withSiteOperation: ( _folder: string, _kind: string, fn: () => unknown ) => fn(),
} ) );
vi.mock( 'cli/lib/sqlite-integration', () => ( {
	keepSqliteIntegrationUpdated: vi.fn(),
	needsSqliteSetup: vi.fn( () => true ),
} ) );
vi.mock( 'cli/lib/site-versions', () => ( {
	getSiteVersion: vi.fn().mockResolvedValue( 'before-upload' ),
} ) );
vi.mock( 'cli/lib/sync-activity' );
vi.mock( 'cli/lib/sync-api', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/sync-api') >() ),
	fetchSyncableSites: vi.fn(),
} ) );
vi.mock( '@studio/providers/services', async ( importOriginal ) => {
	const actual = await importOriginal< typeof import('@studio/providers/services') >();
	const sites = {
		wpcom: { push: vi.fn(), liveChanges: vi.fn() },
		spacefast: { list: vi.fn(), create: vi.fn(), push: vi.fn() },
	};
	return {
		...actual,
		getProviderServices: ( id: keyof typeof sites ) => ( {
			...actual.getProviderServices( id ),
			sites: sites[ id ],
		} ),
	};
} );
vi.mock( 'cli/lib/tracks' );
vi.mock( 'cli/lib/snapshots', () => ( {
	getSnapshotsFromConfig: vi.fn().mockResolvedValue( [] ),
} ) );

const wpcomSites = getProviderServices( 'wpcom' ).sites!;
const site = { id: 'site-1', path: '/test/site', phpVersion: '8.3' } as ConfigSite;
const remoteSite = { id: 42, name: 'Live', syncSupport: 'syncable' } as SyncSite;

const readArchive = ( content: PushContent ) =>
	once(
		( ( content as Extract< PushContent, { kind: 'archive' } > ).file as Readable ).resume(),
		'close'
	);

// Reads the archive to the end, as the real upload does before the push removes it, reports
// `statuses`, then ends with `outcome`.
function pushes( statuses: PushStatus[], outcome?: Error ) {
	vi.mocked( wpcomSites.push ).mockImplementation(
		async ( _config, _site, content: PushContent, _options, onStatus ) => {
			await readArchive( content );
			statuses.forEach( onStatus );
			if ( outcome ) {
				throw outcome;
			}
		}
	);
}

function reported() {
	return vi.mocked( reportSyncActivity ).mock.calls.map( ( [ , activity ] ) => activity );
}

afterEach( () => vi.restoreAllMocks() );

describe( 'CLI: studio push', () => {
	beforeEach( () => {
		vi.clearAllMocks();
		vi.mocked( onCancel ).mockReturnValue( () => true );
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );
		vi.mocked( getSiteVersion ).mockResolvedValue( 'current' );
		vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'token', id: 1 } as never );
		vi.mocked( getSiteByFolder ).mockResolvedValue( site );
		vi.mocked( fetchSyncableSites ).mockResolvedValue( [ remoteSite ] );
		vi.mocked( getRemoteSites ).mockResolvedValue( [] );
		pushes( [] );
		vi.mocked( getExporter ).mockImplementation( async ( { backupFile } ) => {
			return {
				on: vi.fn(),
				export: async () => fs.writeFileSync( backupFile, 'archive' ),
			} as never;
		} );
	} );

	it( 'reports production metadata when the push destination has a wpcomstaging.com address', async () => {
		const destination = {
			...remoteSite,
			url: 'https://example.wpcomstaging.com',
			isStaging: false,
			environmentType: 'production',
		};
		vi.mocked( fetchSyncableSites ).mockResolvedValue( [ destination ] );
		const messages: string[] = [];
		const logger = new Logger< never >( { onProgress: ( message ) => messages.push( message ) } );
		await runCommand( site.path, [ 'all' ], String( destination.id ), logger );
		expect( messages[ messages.length - 1 ] ).toContain( destination.url );
		expect( messages[ messages.length - 1 ] ).toContain(
			'Remote environment: {"isStaging":false,"environmentType":"production"}'
		);
	} );

	it.each( [ false, true ] )(
		'records the successful push and retains intent only on launch failure: %s',
		async ( failed ) => {
			vi.mocked( getRemoteSites ).mockResolvedValue( [ { ...remoteSite, launchAfterPush: true } ] );
			vi.mocked( wpcomSites.push ).mockImplementation(
				async ( _config, _site, content, options, onStatus ) => {
					await readArchive( content );
					expect( options.launchAfterPush ).toBe( true );
					onStatus( { phase: 'launching' } );
					return failed ? { launchError: 'Changes pushed, but launch failed' } : undefined;
				}
			);
			await expect(
				runCommand( site.path, [ 'all' ], String( remoteSite.id ) )
			).resolves.toBeDefined();
			if ( failed ) {
				expect( recordRemoteSitePublish ).not.toHaveBeenCalled();
			} else {
				expect( recordRemoteSitePublish ).toHaveBeenCalledWith(
					'wpcom',
					site.id,
					expect.objectContaining( { launchAfterPush: false } ),
					expect.anything(),
					expect.any( Number )
				);
			}
			expect( reported().at( -1 ) ).toMatchObject( { kind: failed ? 'error' : 'success' } );
		}
	);

	it.each( [
		{ label: 'no linked preview', previews: [], warning: false },
		{ label: 'same version', previews: [ { versionId: 'current' } ], warning: false },
		{ label: 'changed version', previews: [ { versionId: 'older' } ], warning: true },
		{
			label: 'another local site',
			previews: [ { localSiteId: 'other', versionId: 'older' } ],
			warning: false,
		},
		{
			label: 'another live site',
			previews: [ { liveSiteId: 99, versionId: 'older' } ],
			warning: false,
		},
		{ label: 'unknown version', previews: [ { versionId: undefined } ], warning: false },
		{
			label: 'latest preview matches',
			previews: [
				{ versionId: 'current', syncedAt: 20 },
				{ versionId: 'older', syncedAt: 10 },
			],
			warning: false,
		},
		{
			label: 'latest preview differs',
			previews: [
				{ versionId: 'current', syncedAt: 10 },
				{ versionId: 'older', syncedAt: 20 },
			],
			warning: true,
		},
	] )( 'warns without blocking: $label', async ( { previews, warning } ) => {
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue(
			previews.map(
				( preview ) =>
					( {
						url: 'review.example.com',
						atomicSiteId: 123,
						date: 1,
						localSiteId: site.id,
						liveSiteId: remoteSite.id,
						name: 'Design review',
						...preview,
					} ) satisfies Snapshot
			)
		);
		const logger = new Logger();
		const notice = vi.spyOn( logger, 'reportWarning' );

		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ), logger )
		).resolves.toEqual( remoteSite );

		if ( warning ) {
			expect( notice ).toHaveBeenCalledWith( expect.stringContaining( 'Design review' ) );
			expect( notice.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
				vi.mocked( wpcomSites.push ).mock.invocationCallOrder[ 0 ]
			);
		} else {
			expect( notice ).not.toHaveBeenCalledWith( expect.stringContaining( 'Design review' ) );
		}
	} );

	it.each( [
		{ options: [ 'all' ], warns: true },
		{ options: [ 'sqls' ], warns: true },
		{ options: [ 'uploads' ], warns: false },
	] as const )( 'says users aren’t published: $options', async ( { options, warns } ) => {
		const logger = new Logger();
		const notice = vi.spyOn( logger, 'reportWarning' );
		vi.spyOn( fs, 'readdirSync' ).mockReturnValue( [] );

		await runCommand( site.path, [ ...options ], String( remoteSite.id ), logger );

		const users = expect.stringContaining( 'Users aren’t published' );
		if ( warns ) {
			expect( notice ).toHaveBeenCalledWith( users );
		} else {
			expect( notice ).not.toHaveBeenCalledWith( users );
		}
	} );

	// The phase gates cancelling a push, so every UI must see it move on.
	it( 'reports each phase, then the result', async () => {
		pushes( [
			{ phase: 'uploading', progress: 100 },
			{ phase: 'creatingRemoteBackup' },
			{ phase: 'applyingChanges', progress: 10 },
		] );

		await runCommand( site.path, [ 'all' ], String( remoteSite.id ) );

		expect(
			reported().map( ( activity ) => ( 'phase' in activity ? activity.phase : activity.kind ) )
		).toEqual( [
			'pending',
			'pending',
			'creatingBackup',
			'uploading',
			'creatingRemoteBackup',
			'applyingChanges',
			'success',
		] );
		expect( reported()[ 1 ] ).toMatchObject( { remoteSiteId: remoteSite.id } );
	} );

	it( 'reports upload progress only when it changes', async () => {
		pushes( [
			{ phase: 'uploading', progress: 10 },
			{ phase: 'uploading', progress: 10.2 },
			{ phase: 'uploading', progress: 10.4 },
			{ phase: 'uploading', progress: 50 },
		] );
		const progress = vi.spyOn( Logger.prototype, 'reportProgress' );

		await runCommand( site.path, [ 'all' ], String( remoteSite.id ), new Logger() );

		expect( progress.mock.calls.map( ( [ message ] ) => message ) ).toEqual( [
			expect.stringContaining( '22%' ),
			expect.stringContaining( '30%' ),
		] );
	} );
	it( 'leaves wp-config.php out of the pushed archive', async () => {
		await runCommand( site.path, [ 'sqls' ], String( remoteSite.id ) );

		expect( getExporter ).toHaveBeenCalledWith(
			expect.objectContaining( { excludeWpConfig: true } )
		);
	} );

	it( 'stops before uploading when an --include-only path is not in wp-content', async () => {
		const sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-push-test' ) );
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'themes', 'robs-club' ), { recursive: true } );
		vi.mocked( getSiteByFolder ).mockResolvedValue( { ...site, path: sitePath } );

		await expect(
			runCommand( sitePath, [ 'themes' ], String( remoteSite.id ), undefined, {
				includeOnly: [ 'robs-club' ],
			} )
		).rejects.toThrow( 'robs-club (did you mean themes/robs-club?)' );
		expect( wpcomSites.push ).not.toHaveBeenCalled();

		await runCommand( sitePath, [ 'themes' ], String( remoteSite.id ), undefined, {
			includeOnly: [ 'themes/robs-club' ],
		} );
		expect( getExporter ).toHaveBeenCalledWith(
			expect.objectContaining( { specificSelectionPaths: [ 'themes/robs-club' ] } )
		);
		fs.rmSync( sitePath, { recursive: true, force: true } );
	} );

	it.each( [
		{ options: [ 'themes' ], paths: [ 'themes' ] },
		{ options: [ 'plugins' ], paths: [ 'plugins' ] },
		{ options: [ 'sqls', 'uploads' ], paths: [ 'uploads' ] },
		{ options: [ 'contents' ], paths: [ 'index.php', 'mu-plugins' ] },
		{ options: [ 'all' ], paths: undefined },
	] as { options: SyncOption[]; paths?: string[] }[] )(
		'archives only the wp-content folders that $options picks',
		async ( { options, paths } ) => {
			const sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-push-test' ) );
			const wpContent = path.join( sitePath, 'wp-content' );
			for ( const folder of [ 'mu-plugins', 'plugins', 'themes', 'uploads' ] ) {
				fs.mkdirSync( path.join( wpContent, folder ), { recursive: true } );
			}
			fs.writeFileSync( path.join( wpContent, 'index.php' ), '<?php' );
			vi.mocked( getSiteByFolder ).mockResolvedValue( { ...site, path: sitePath } );

			await runCommand( sitePath, options, String( remoteSite.id ) );

			const exported = vi.mocked( getExporter ).mock.calls[ 0 ][ 0 ].specificSelectionPaths;
			expect( exported?.sort() ).toEqual( paths );
			fs.rmSync( sitePath, { recursive: true, force: true } );
		}
	);

	it( 'explains a database the live site failed to import', async () => {
		pushes(
			[ { phase: 'applyingChanges' } ],
			new RemoteSiteError(
				'The database failed to import on the live site. Review your database and try again.',
				'remote_import'
			)
		);

		await expect( runCommand( site.path, [ 'all' ], String( remoteSite.id ) ) ).rejects.toThrow(
			'The database failed to import on the live site.'
		);
		expect( reported().at( -1 ) ).toMatchObject( {
			kind: 'error',
			message: expect.stringContaining( 'The database failed to import on the live site.' ),
		} );
	} );
} );

describe( 'CLI: studio push when the live site changed since the last sync', () => {
	const connection = {
		...remoteSite,
		localSiteId: site.id,
		lastPullTimestamp: '2026-11-01T10:00:00.000Z',
		lastPushTimestamp: '2026-11-03T10:00:00.000Z',
	};

	beforeEach( () => {
		vi.clearAllMocks();
		vi.mocked( onCancel ).mockReturnValue( () => true );
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );
		vi.mocked( getSiteVersion ).mockResolvedValue( 'current' );
		vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'token', id: 1 } as never );
		vi.mocked( getSiteByFolder ).mockResolvedValue( site );
		vi.mocked( fetchSyncableSites ).mockResolvedValue( [ remoteSite ] );
		vi.mocked( getRemoteSites ).mockResolvedValue( [ connection ] );
		vi.mocked( wpcomSites.liveChanges! ).mockResolvedValue( {
			posts: 2,
			comments: 5,
			siteDesign: 0,
		} );
		pushes( [] );
		vi.mocked( getExporter ).mockImplementation( async ( { backupFile } ) => {
			return {
				on: vi.fn(),
				export: async () => fs.writeFileSync( backupFile, 'archive' ),
			} as never;
		} );
	} );

	it( 'refuses to replace the live database when it cannot ask', async () => {
		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toMatchObject( {
			code: 'live_changed',
			message: expect.stringContaining( 'Live has 2 content changes and 5 new comments' ),
		} );

		expect( wpcomSites.liveChanges ).toHaveBeenCalledWith(
			{ token: 'token' },
			expect.objectContaining( { id: remoteSite.id } ),
			connection.lastPushTimestamp
		);
		expect( getExporter ).not.toHaveBeenCalled();
		expect( wpcomSites.push ).not.toHaveBeenCalled();
		expect( reported().at( -1 ) ).toMatchObject( {
			kind: 'error',
			code: 'live_changed',
			summary: 'Since your last sync, Live has 2 content changes and 5 new comments.',
		} );
		expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
			TRACKS_EVENTS.SYNC_PUSH,
			expect.objectContaining( { success: false, failure_reason: 'live_changed' } )
		);
	} );

	it( 'prints the live changes and an overwrite flag hint without repeating the pull alternative', async () => {
		vi.mocked( exitOnCancel ).mockReturnValueOnce( vi.fn() );
		const tty = Object.getOwnPropertyDescriptor( process.stdin, 'isTTY' );
		Object.defineProperty( process.stdin, 'isTTY', { value: false, configurable: true } );
		const reportError = vi.spyOn( Logger.prototype, 'reportError' ).mockImplementation( () => {} );
		try {
			await commandHandler( {
				path: site.path,
				options: [ 'all' ],
				remoteSite: String( remoteSite.id ),
				'remote-site': String( remoteSite.id ),
				'dry-run': false,
				dryRun: false,
				'include-only': undefined,
				includeOnly: undefined,
				'overwrite-live-changes': undefined,
				overwriteLiveChanges: undefined,
				_: [],
				$0: 'studio push',
			} );
		} finally {
			if ( tty ) Object.defineProperty( process.stdin, 'isTTY', tty );
			else Reflect.deleteProperty( process.stdin, 'isTTY' );
		}
		expect( reportError ).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining( {
				code: 'live_changed',
				message:
					'Since your last sync, Live has 2 content changes and 5 new comments. Publishing replaces the live database, so anything new there would be lost. Pulling keeps it, but replaces your local database. To publish anyway, run the command again with --overwrite-live-changes.',
			} )
		);
	} );

	it( 'pushes over the live changes when told to', async () => {
		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ), undefined, {
				overwriteLiveChanges: true,
			} )
		).resolves.toBe( remoteSite );

		expect( wpcomSites.liveChanges ).not.toHaveBeenCalled();
		expect( wpcomSites.push ).toHaveBeenCalled();
	} );

	it( 'asks when it can, and stops when the user keeps the live changes', async () => {
		const confirmOverwriteLiveChanges = vi.fn( async () => false );

		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ), undefined, {
				confirmOverwriteLiveChanges,
			} )
		).resolves.toBe( undefined );

		expect( confirmOverwriteLiveChanges ).toHaveBeenCalledExactlyOnceWith(
			expect.stringContaining( 'Live has 2 content changes and 5 new comments' )
		);
		expect( wpcomSites.push ).not.toHaveBeenCalled();
		expect( reported().at( -1 ) ).toMatchObject( { kind: 'cancelled' } );
	} );

	it( 'asks when it can, and pushes when the user overwrites the live changes', async () => {
		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ), undefined, {
				confirmOverwriteLiveChanges: async () => true,
			} )
		).resolves.toBe( remoteSite );

		expect( wpcomSites.push ).toHaveBeenCalled();
	} );

	it( 'pushes when nothing changed live', async () => {
		vi.mocked( wpcomSites.liveChanges! ).mockResolvedValue( {
			posts: 0,
			comments: 0,
			siteDesign: 0,
		} );

		await expect( runCommand( site.path, [ 'all' ], String( remoteSite.id ) ) ).resolves.toBe(
			remoteSite
		);
	} );

	it( 'refuses when only the site design changed live', async () => {
		vi.mocked( wpcomSites.liveChanges! ).mockResolvedValue( {
			posts: 0,
			comments: 0,
			siteDesign: 1,
		} );

		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toMatchObject( {
			code: 'live_changed',
			message: expect.stringContaining( 'Live has 1 design change' ),
		} );
		expect( wpcomSites.push ).not.toHaveBeenCalled();
	} );

	it( 'does not check a push that leaves the database alone', async () => {
		vi.spyOn( fs, 'readdirSync' ).mockReturnValueOnce( [] );
		await runCommand( site.path, [ 'uploads' ], String( remoteSite.id ) );

		expect( wpcomSites.liveChanges ).not.toHaveBeenCalled();
		expect( wpcomSites.push ).toHaveBeenCalled();
	} );

	it( 'does not check a site that was never pulled or pushed', async () => {
		vi.mocked( getRemoteSites ).mockResolvedValue( [] );

		await runCommand( site.path, [ 'all' ], String( remoteSite.id ) );

		expect( wpcomSites.liveChanges ).not.toHaveBeenCalled();
		expect( wpcomSites.push ).toHaveBeenCalled();
	} );

	it( 'counts live changes from when the pushed database went live', async () => {
		vi.mocked( wpcomSites.liveChanges! ).mockResolvedValue( {
			posts: 0,
			comments: 0,
			siteDesign: 0,
		} );
		let now = Date.parse( '2026-11-05T10:00:00.000Z' );
		const clock = vi.spyOn( Date, 'now' ).mockImplementation( () => now );
		vi.mocked( wpcomSites.push ).mockImplementation(
			async ( _config, _site, content: PushContent, _options, onStatus ) => {
				await readArchive( content );
				now += 60_000;
				onStatus( { phase: 'finishing' } );
				now += 60_000;
				onStatus( { phase: 'finishing' } );
			}
		);

		await runCommand( site.path, [ 'all' ], String( remoteSite.id ) );
		clock.mockRestore();

		expect( vi.mocked( recordRemoteSitePublish ).mock.lastCall?.[ 4 ] ).toBe(
			Date.parse( '2026-11-05T10:01:00.000Z' )
		);
	} );

	it( 'refuses, and records no sync, when the live site changes while the push runs', async () => {
		vi.mocked( wpcomSites.liveChanges! ).mockResolvedValue( {
			posts: 0,
			comments: 0,
			siteDesign: 0,
		} );
		pushes( [], new LiveChangedError( { posts: 0, comments: 0, siteDesign: 0, orders: 1 } ) );

		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toMatchObject( {
			code: 'live_changed',
			message: expect.stringContaining( 'Live had 1 new or updated order during the push.' ),
		} );
		expect( recordRemoteSitePublish ).not.toHaveBeenCalled();
		expect( reported().at( -1 ) ).toMatchObject( {
			code: 'live_changed',
			summary: 'Live had 1 new or updated order during the push.',
		} );
	} );

	it.each( [
		{ found: 0, overwriteLiveChanges: false, watches: true },
		{ found: 1, overwriteLiveChanges: false, watches: false },
		{ found: 0, overwriteLiveChanges: true, watches: false },
	] )(
		'watches for changes during the push only when it found none ($found) and wasn’t told to overwrite them ($overwriteLiveChanges)',
		async ( { found, overwriteLiveChanges, watches } ) => {
			vi.mocked( wpcomSites.liveChanges! ).mockResolvedValue( {
				posts: found,
				comments: 0,
				siteDesign: 0,
			} );
			await runCommand( site.path, [ 'all' ], String( remoteSite.id ), undefined, {
				overwriteLiveChanges,
				confirmOverwriteLiveChanges: async () => true,
			} );
			expect( vi.mocked( wpcomSites.push ).mock.lastCall?.[ 3 ].unchangedAt ).toEqual(
				watches ? expect.any( String ) : undefined
			);
		}
	);

	it( 'refuses when the live site cannot be checked', async () => {
		vi.mocked( wpcomSites.liveChanges! ).mockRejectedValue( new Error( 'Forbidden' ) );

		await expect(
			runCommand( site.path, [ 'all' ], String( remoteSite.id ) )
		).rejects.toMatchObject( {
			code: 'live_changed',
			message: expect.stringContaining( 'Couldn’t check Live for changes.' ),
		} );
		expect( wpcomSites.push ).not.toHaveBeenCalled();
		expect( reported().at( -1 ) ).toMatchObject( {
			code: 'live_changed',
			summary: 'Couldn’t check Live for changes.',
		} );
	} );
} );

describe( 'CLI: studio push to a provider that publishes a static copy', () => {
	const space = {
		id: 'spc_1',
		name: 'My Site',
		url: 'https://my-site.space.fast',
		slug: 'my-site',
		teamId: 'team_1',
	};
	const spacefastSites = getProviderServices( 'spacefast' ).sites!;
	const files: PushContent = {
		kind: 'files',
		files: [ { path: 'index.html', size: 4, read: async () => new Uint8Array() } ],
	};

	beforeEach( () => {
		vi.clearAllMocks();
		vi.mocked( getSiteVersion ).mockResolvedValue( 'before-upload' );
		vi.mocked( onCancel ).mockReturnValue( () => true );
		vi.mocked( getSiteByFolder ).mockResolvedValue( { ...site, name: 'My Site' } );
		vi.mocked( readFreshProviderConfig ).mockResolvedValue( { apiKey: 'sfa_key' } );
		vi.mocked( spacefastSites.list ).mockResolvedValue( [] );
		vi.mocked( exportStaticContent ).mockImplementation(
			async ( _path, _url, _output, beforeExport, onStep ) => {
				expect( getSiteVersion ).not.toHaveBeenCalled();
				onStep?.( 'startingSite' );
				await beforeExport?.();
				expect( getSiteVersion ).toHaveBeenCalledExactlyOnceWith( site.id, site.path );
				onStep?.( 'generatingStaticSite' );
				onStep?.( 'stoppingSite' );
				return files;
			}
		);
	} );

	it( 'publishes the export to the only connected site, and reports and records it as that provider’s', async () => {
		vi.mocked( getRemoteSites ).mockResolvedValue( [
			{
				...space,
				id: 'spc_2',
				localSiteId: site.id,
				lastPushTimestamp: '2026-11-01T00:00:00Z',
				lastPullTimestamp: null,
			},
		] );

		await expect( runCommand( site.path, undefined, 'spacefast' ) ).resolves.toMatchObject( {
			id: 'spc_2',
		} );

		expect( exportStaticContent ).toHaveBeenCalledWith(
			site.path,
			space.url,
			expect.any( String ),
			expect.any( Function ),
			expect.any( Function )
		);
		expect( spacefastSites.push ).toHaveBeenCalledWith(
			{ apiKey: 'sfa_key' },
			expect.objectContaining( { id: 'spc_2' } ),
			files,
			expect.objectContaining( { optionsToSync: [ 'all' ] } ),
			expect.any( Function ),
			expect.any( AbortSignal )
		);
		expect( recordRemoteSitePublish ).toHaveBeenCalledWith(
			'spacefast',
			site.id,
			expect.objectContaining( { id: 'spc_2' } ),
			'before-upload',
			undefined
		);
		expect(
			reported().flatMap( ( activity ) =>
				'phase' in activity && activity.phase ? [ activity.phase ] : []
			)
		).toEqual( [ 'startingSite', 'generatingStaticSite', 'stoppingSite' ] );
		expect( reported().at( -1 ) ).toEqual( {
			kind: 'success',
			direction: 'push',
			provider: 'spacefast',
			remoteSiteId: 'spc_2',
		} );
	} );

	it( 'publishes for the current address of a connected site renamed since the last push', async () => {
		const renamed = { ...space, url: 'https://renamed.space.fast', slug: 'renamed' };
		vi.mocked( spacefastSites.list ).mockResolvedValue( [ renamed ] );
		vi.mocked( getRemoteSites ).mockResolvedValue( [
			{ ...space, localSiteId: site.id, lastPushTimestamp: null, lastPullTimestamp: null },
		] );

		await runCommand( site.path, undefined, 'spacefast' );

		expect( vi.mocked( exportStaticContent ).mock.calls[ 0 ][ 1 ] ).toBe( renamed.url );
		expect( recordRemoteSitePublish ).toHaveBeenCalledWith(
			'spacefast',
			site.id,
			expect.objectContaining( { url: renamed.url } ),
			'before-upload',
			undefined
		);
	} );

	it( 'asks which site when several are connected and there is no terminal to pick one in', async () => {
		vi.mocked( getRemoteSites ).mockResolvedValue(
			[ 'spc_1', 'spc_2' ].map( ( id ) => ( {
				...space,
				id,
				localSiteId: site.id,
				lastPushTimestamp: null,
				lastPullTimestamp: null,
			} ) )
		);

		await expect( runCommand( site.path, undefined, 'spacefast' ) ).rejects.toThrow(
			'Choose one with `--remote-site`: spacefast:spc_1 (https://my-site.space.fast), spacefast:spc_2'
		);
		expect( spacefastSites.push ).not.toHaveBeenCalled();
	} );

	it( 'says what it would publish without publishing on a dry run', async () => {
		vi.mocked( spacefastSites.list ).mockResolvedValue( [ space ] );
		const log = vi.spyOn( console, 'log' ).mockImplementation( () => {} );

		await expect(
			runCommand( site.path, undefined, 'spacefast:my-site', undefined, { dryRun: true } )
		).resolves.toBeUndefined();

		expect( log ).toHaveBeenCalledWith(
			expect.stringContaining( 'Push "My Site" to My Site (https://my-site.space.fast)' )
		);
		expect( exportStaticContent ).not.toHaveBeenCalled();
		expect( spacefastSites.push ).not.toHaveBeenCalled();
		expect( reportSyncActivity ).not.toHaveBeenCalled();
	} );

	it( 'stops when the review declines, and says the site was named rather than picked', async () => {
		vi.mocked( spacefastSites.list ).mockResolvedValue( [ space ] );
		const review = vi.fn().mockResolvedValue( false );

		await expect(
			runCommand( site.path, undefined, 'spacefast:my-site', undefined, { review } )
		).resolves.toBeUndefined();

		expect( review ).toHaveBeenCalledWith(
			expect.stringContaining( 'Replaces on the remote site: pages' ),
			{
				picked: false,
			}
		);
		expect( exportStaticContent ).not.toHaveBeenCalled();
		expect( spacefastSites.push ).not.toHaveBeenCalled();
	} );

	it( 'asks for a site when there is no terminal to pick one in', async () => {
		vi.mocked( getRemoteSites ).mockResolvedValue( [] );
		vi.mocked( spacefastSites.list ).mockResolvedValue( [ space ] );

		await expect( runCommand( site.path, undefined, 'spacefast' ) ).rejects.toThrow(
			'Choose a site with `--remote-site spacefast:<site>`'
		);
		expect( spacefastSites.push ).not.toHaveBeenCalled();
	} );

	it( 'publishes to the site an ID or URL names', async () => {
		vi.mocked( spacefastSites.list ).mockResolvedValue( [ space ] );

		await runCommand( site.path, undefined, 'spacefast:my-site.space.fast' );

		expect( spacefastSites.push ).toHaveBeenCalledWith(
			expect.anything(),
			space,
			files,
			expect.anything(),
			expect.anything(),
			expect.anything()
		);
	} );
} );
