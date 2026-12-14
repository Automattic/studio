import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { confirm, input } from '@inquirer/prompts';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { getRemoteSites } from '@studio/common/lib/remote-sites';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { vi } from 'vitest';
import { archiveSiteContent, cleanup } from 'cli/lib/archive';
import { prepareStudioPlugin } from 'cli/lib/studio-plugin';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { findEditedDefaultThemes } from 'cli/lib/edited-default-themes';
import { buildPreviewSite, getLivePreviewSite } from 'cli/lib/preview-sites';
import { exportBlueprint } from 'cli/lib/blueprint-export';
import { withSiteOperation } from 'cli/lib/site-operations';
import { getSnapshotsFromConfig, saveSnapshotToConfig } from 'cli/lib/snapshots';
import { reportSyncActivity } from 'cli/lib/sync-activity';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { Logger, LoggerError } from 'cli/logger';
import { runCommand } from '../create';

const mockReportSuccess = vi.fn();
const mockReportError = vi.fn();

const pluginFile = vi.hoisted( () => ( {
	name: 'wp-content/plugins/wp-studio/wp-studio.php',
	sourcePath: '/studio/php/wp-studio/wp-studio.php',
} ) );
vi.mock( '@studio/common/lib/auth-token', { spy: true } );
vi.mock( '@studio/common/lib/remote-sites' );
vi.mock( '@inquirer/prompts' );
vi.mock( 'cli/lib/browser' );
vi.mock( 'cli/lib/cli-config/snapshots', async () => ( {
	...( await vi.importActual( 'cli/lib/cli-config/snapshots' ) ),
	getNextSnapshotSequence: vi.fn().mockReturnValue( 1 ),
} ) );
vi.mock( 'cli/lib/cli-config/sites', async () => ( {
	...( await vi.importActual( 'cli/lib/cli-config/sites' ) ),
	getSiteByFolder: vi.fn(),
} ) );
vi.mock( 'cli/lib/validation', () => ( {
	validateSiteSize: vi.fn(),
} ) );
vi.mock( 'cli/lib/archive' );
vi.mock( 'cli/lib/blueprint-export' );
vi.mock( 'cli/lib/studio-plugin', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/studio-plugin') >() ),
	prepareStudioPlugin: vi.fn( async () => ( {
		files: [ pluginFile ],
		[ Symbol.asyncDispose ]: async () => undefined,
	} ) ),
} ) );
vi.mock( '@studio/common/lib/studio-referral', () => ( {
	requestStudioReferral: vi.fn( async () => ( {
		inviteUrl: 'https://wordpress.studio/invite/abc',
	} ) ),
} ) );
vi.mock( 'cli/lib/sync-activity' );
vi.mock( 'cli/lib/edited-default-themes', () => ( {
	findEditedDefaultThemes: vi.fn().mockResolvedValue( [] ),
} ) );
vi.mock( '@studio/common/lib/site-tracks' );
vi.mock( 'cli/lib/api' );
vi.mock( 'cli/lib/preview-sites' );
vi.mock( 'cli/lib/snapshots', async () => ( {
	...( await vi.importActual( 'cli/lib/snapshots' ) ),
	getSnapshotsFromConfig: vi.fn().mockResolvedValue( [] ),
	saveSnapshotToConfig: vi.fn(),
} ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn( async () => undefined ) };
} );
vi.mock( 'cli/logger', () => ( {
	Logger: class {
		reportStart = vi.fn();
		reportSuccess = mockReportSuccess;
		reportError = mockReportError;
		reportProgress = vi.fn();
		reportWarning = vi.fn();
		reportResult = vi.fn();
		spinner = {};
		currentAction = null;
	},
	LoggerError: class LoggerError extends Error {},
} ) );

vi.mock( 'cli/lib/site-versions', () => ( {
	getSiteVersion: vi.fn().mockResolvedValue( 'version-1' ),
} ) );
vi.mock( 'cli/lib/site-operations', () => ( {
	withSiteOperation: vi.fn( ( _folder: string, _kind: string, fn: () => unknown ) => fn() ),
} ) );

describe( 'Preview Create Command', () => {
	const mockFolder = '/test/folder';
	const mockBasename = 'folder';
	const mockDate = 1234567890;
	const mockArchivePath = path.join( os.tmpdir(), `${ mockBasename }-${ mockDate }.zip` );
	const mockSiteUrl = 'test-preview.example.com';
	const mockAtomicSiteId = 12345;
	const mockShareUrl = `https://${ mockSiteUrl }/?share=abc123`;
	const mockPreview = {
		id: mockAtomicSiteId,
		name: mockSiteUrl,
		url: `https://${ mockSiteUrl }`,
		shareUrl: mockShareUrl,
		liveSiteId: 777,
	};
	const mockAuthToken = {
		accessToken: 'mock-auth-token',
		id: 123,
		expiresIn: 3600,
		expirationTime: Date.now() + 3600000,
		email: 'test@example.com',
		displayName: 'Test User',
	};
	const mockArchiver = {
		on: vi.fn(),
		pipe: vi.fn(),
		directory: vi.fn(),
		file: vi.fn(),
		finalize: vi.fn().mockResolvedValue( undefined ),
	};

	beforeEach( () => {
		vi.clearAllMocks();
		vi.mocked( exportBlueprint ).mockImplementation( async ( _site, bundlePath ) =>
			writeFileSync( bundlePath, 'zip' )
		);
		vi.mocked( getSiteTracksProps ).mockImplementation( async ( _folder, preview ) => ( {
			site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
			...( preview ? { preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a' } : {} ),
		} ) );
		vi.spyOn( Date, 'now' ).mockReturnValue( mockDate );
		vi.spyOn( path, 'basename' ).mockReturnValue( mockBasename );

		vi.mocked( readAuthToken ).mockResolvedValue( mockAuthToken );
		vi.mocked( getSiteByFolder ).mockResolvedValue( {
			id: 'site-123',
			path: mockFolder,
			name: 'Test Site',
			port: 8080,
			phpVersion: '8.0',
		} );
		vi.mocked( archiveSiteContent, { partial: true } ).mockResolvedValue( mockArchiver );
		vi.mocked( cleanup ).mockResolvedValue( undefined );
		vi.mocked( buildPreviewSite ).mockResolvedValue( mockPreview );
		vi.mocked( saveSnapshotToConfig ).mockResolvedValue( {
			url: mockSiteUrl,
			atomicSiteId: mockAtomicSiteId,
			localSiteId: 'site-123',
			date: mockDate,
			name: 'Test Site Preview 1',
			sequence: 1,
			userId: mockAuthToken.id,
			shareUrl: mockShareUrl,
		} );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
	} );

	it( 'warns about an edited default theme, also when the preview is ready', async () => {
		vi.mocked( findEditedDefaultThemes ).mockResolvedValueOnce( [ 'Twenty Twenty-Five' ] );
		const logger = new Logger();

		await runCommand( mockFolder, undefined, logger );

		expect( findEditedDefaultThemes ).toHaveBeenCalledWith( mockFolder );
		expect( logger.reportWarning ).toHaveBeenCalledWith(
			expect.stringContaining( 'This preview uses the original theme files for Twenty Twenty-Five' )
		);
		expect( reportSyncActivity ).toHaveBeenLastCalledWith( 'site-123', {
			kind: 'success',
			direction: 'preview',
			warning: expect.stringContaining(
				'This preview uses the original theme files for Twenty Twenty-Five'
			),
		} );
	} );

	it( 'still creates the preview when the theme check fails', async () => {
		vi.mocked( findEditedDefaultThemes ).mockRejectedValueOnce( new Error( 'EACCES' ) );
		const logger = new Logger();

		await runCommand( mockFolder, undefined, logger );

		expect( logger.reportWarning ).not.toHaveBeenCalled();
		expect( reportSyncActivity ).toHaveBeenLastCalledWith( 'site-123', {
			kind: 'success',
			direction: 'preview',
			warning: undefined,
		} );
	} );

	it.each( [
		{ selection: undefined, ids: [ 1 ], expected: 1 },
		{ selection: undefined, ids: [ 1, 2 ], expected: undefined },
		{ selection: '2', ids: [ 1, 2 ], expected: 2 },
		{ selection: 'none', ids: [ 1 ], expected: undefined },
		{ selection: '9', ids: [ 1, 2 ], invalid: true },
		{ selection: '3', ids: [ 1, 2 ], invalid: true },
	] )(
		'applies live-site $selection with connected sites $ids',
		async ( { selection, ids, expected, invalid } ) => {
			const actual =
				await vi.importActual< typeof import('cli/lib/preview-sites') >( 'cli/lib/preview-sites' );
			vi.mocked( getLivePreviewSite ).mockImplementationOnce( actual.getLivePreviewSite );
			vi.mocked( getRemoteSites ).mockResolvedValue( [
				...ids.map( ( id ) => ( { id } ) ),
				{ id: 3, pushNeedsUpgrade: true },
			] as Awaited< ReturnType< typeof getRemoteSites > > );
			const result = runCommand( mockFolder, 'Preview', undefined, selection );
			if ( invalid ) {
				await expect( result ).rejects.toThrow();
				expect( buildPreviewSite ).not.toHaveBeenCalled();
			} else {
				await result;
				expect( buildPreviewSite ).toHaveBeenCalledWith(
					mockAuthToken.accessToken,
					mockArchivePath,
					{ name: 'Preview' },
					{ originId: 'site-123', liveSiteId: expected },
					expect.any( Function )
				);
			}
		}
	);

	it( 'creates the preview on WordPress.com for any account', async () => {
		await runCommand( mockFolder );

		expect( exportBlueprint ).not.toHaveBeenCalled();

		expect( withSiteOperation ).toHaveBeenCalledWith(
			mockFolder,
			'export',
			expect.any( Function )
		);
		expect( prepareStudioPlugin ).toHaveBeenCalledWith(
			mockFolder,
			{
				href: expect.stringContaining(
					'https://wordpress.studio/invite/abc?utm_source=preview-badge'
				),
				remixHref: expect.stringMatching(
					/^https:\/\/wordpress\.studio\/remix\/site\/\?utm_source=preview-badge&.*invite=abc/
				),
			},
			undefined
		);
		expect( archiveSiteContent ).toHaveBeenCalledWith( mockFolder, mockArchivePath, {
			onWpcom: true,
			extraFiles: [ pluginFile ],
		} );
		expect( buildPreviewSite ).toHaveBeenCalledWith(
			mockAuthToken.accessToken,
			mockArchivePath,
			{ name: 'Test Site Preview 1' },
			{ originId: 'site-123', liveSiteId: undefined },
			expect.any( Function )
		);
		expect( saveSnapshotToConfig ).toHaveBeenCalledWith(
			mockFolder,
			mockPreview,
			mockAuthToken.id,
			'Test Site Preview 1',
			'version-1',
			false
		);
		expect( mockReportSuccess ).toHaveBeenCalledWith(
			`Preview site available at: ${ mockShareUrl }`
		);
		expect( mockReportError ).not.toHaveBeenCalled();
		expect( cleanup ).toHaveBeenCalledWith( mockArchivePath );
	} );

	it( 'carries a copy of the site when the user lets visitors copy it', async () => {
		await runCommand( mockFolder, undefined, undefined, undefined, true );

		expect( prepareStudioPlugin ).toHaveBeenCalledWith(
			mockFolder,
			expect.anything(),
			expect.stringContaining( 'studio-preview-copy-' )
		);
		expect( saveSnapshotToConfig ).toHaveBeenCalledWith(
			mockFolder,
			mockPreview,
			mockAuthToken.id,
			'Test Site Preview 1',
			'version-1',
			true
		);
	} );

	it( "records a successful preview_site_create Tracks event with the site's preview count", async () => {
		const preview = ( localSiteId: string, userId: number, date: number ) => ( {
			url: `${ localSiteId }-${ userId }-${ date }.example.com`,
			atomicSiteId: 1,
			localSiteId,
			userId,
			name: 'Preview',
			date,
		} );
		// Counts this user's unexpired previews of this site, the new one included.
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [
			preview( 'site-123', mockAuthToken.id, Date.now() ),
			preview( 'site-123', mockAuthToken.id, Date.now() - 1000 ),
			preview( 'site-123', mockAuthToken.id, 0 ),
			preview( 'other-site', mockAuthToken.id, Date.now() ),
			preview( 'site-123', mockAuthToken.id + 1, Date.now() ),
		] );

		await runCommand( mockFolder );

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_CREATE,
			expect.objectContaining( {
				blog_id: mockAtomicSiteId,
				success: true,
				site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
				preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
				time_ms: expect.any( Number ),
				site_preview_count: 2,
			} )
		);
	} );

	it( 'omits preview_id when creation fails before a preview record exists', async () => {
		vi.mocked( buildPreviewSite ).mockRejectedValueOnce( new Error( 'Upload failed' ) );
		await expect( runCommand( mockFolder ) ).rejects.toThrow();
		expect( getSiteTracksProps ).toHaveBeenCalledWith( { siteFolder: mockFolder }, undefined );
		const props = vi
			.mocked( recordTracksEvent )
			.mock.calls.find( ( [ event ] ) => event === TRACKS_EVENTS.PREVIEW_SITE_CREATE )?.[ 1 ];
		expect( props ).toMatchObject( {
			success: false,
			site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
		} );
		expect( props ).not.toHaveProperty( 'preview_id' );
		// No WordPress.com site exists yet.
		expect( props?.blog_id ).toBeUndefined();
	} );

	it( 'keeps preview context when a failure follows saving the preview', async () => {
		vi.mocked( getSnapshotsFromConfig ).mockRejectedValueOnce( new Error( 'Read failed' ) );
		await expect( runCommand( mockFolder, 'Preview' ) ).rejects.toThrow();
		expect( getSiteTracksProps ).toHaveBeenCalledWith(
			{ siteFolder: mockFolder },
			expect.objectContaining( {
				atomicSiteId: mockAtomicSiteId,
			} )
		);
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_CREATE,
			expect.objectContaining( {
				blog_id: mockAtomicSiteId,
				success: false,
				preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
			} )
		);
	} );

	it( 'preserves a successful operation and its event when ID storage is unavailable', async () => {
		vi.mocked( getSiteTracksProps ).mockResolvedValueOnce( {} );
		await runCommand( mockFolder );
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_CREATE,
			expect.objectContaining( { success: true } )
		);
	} );

	it( 'records a failed preview_site_create Tracks event with a failure_reason', async () => {
		vi.mocked( buildPreviewSite ).mockRejectedValue(
			new LoggerError( 'Failed to upload archive' )
		);

		await expect( runCommand( mockFolder ) ).rejects.toThrow( LoggerError );

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_CREATE,
			expect.objectContaining( {
				success: false,
				failure_reason: 'upload',
				time_ms: expect.any( Number ),
			} )
		);
	} );

	it( 'should handle authentication errors', async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( null );

		await expect( runCommand( mockFolder ) ).rejects.toThrow( LoggerError );
		expect( archiveSiteContent ).not.toHaveBeenCalled();
	} );

	it( 'should offer to sign in at a terminal and carry on creating the preview', async () => {
		const directory = mkdtempSync( path.join( os.tmpdir(), 'studio-preview-create-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', directory );
		vi.mocked( readAuthToken ).mockReset();
		vi.mocked( confirm ).mockResolvedValue( true );
		vi.mocked( input ).mockResolvedValue( 'pasted-token' );
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue( {
				ok: true,
				json: async () => ( { ID: 123, email: 'test@example.com', display_name: 'Test User' } ),
			} )
		);
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		const isTTY = [ process.stdin.isTTY, process.stdout.isTTY ];
		process.stdin.isTTY = process.stdout.isTTY = true;

		try {
			await runCommand( mockFolder );
		} finally {
			[ process.stdin.isTTY, process.stdout.isTTY ] = isTTY;
		}

		expect( await readAuthToken() ).toMatchObject( { accessToken: 'pasted-token', id: 123 } );
		rmSync( directory, { recursive: true, force: true } );
		expect( buildPreviewSite ).toHaveBeenCalled();
		const started = vi
			.mocked( recordTracksEvent )
			.mock.calls.find( ( [ name ] ) => name === TRACKS_EVENTS.WPCOM_AUTH_STARTED );
		expect( started?.[ 1 ] ).toEqual(
			expect.objectContaining( { auth_attempt_id: expect.any( String ), source: 'cli' } )
		);
		expect( recordTracksEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.WPCOM_AUTH, {
			...started?.[ 1 ],
			success: true,
		} );
	} );

	it( 'should always clean up archive file even on error', async () => {
		vi.mocked( buildPreviewSite ).mockImplementation( () => {
			throw new LoggerError( 'Upload failed' );
		} );

		await expect( runCommand( mockFolder ) ).rejects.toThrow( LoggerError );

		expect( cleanup ).toHaveBeenCalledWith( mockArchivePath );
	} );
} );
