import { writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { DEMO_SITE_EXPIRATION_DAYS } from '@studio/common/constants';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { Archiver } from 'archiver';
import { vi } from 'vitest';
import { archiveSiteContent, cleanup } from 'cli/lib/archive';
import { prepareStudioPlugin } from 'cli/lib/studio-plugin';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { buildPreviewSite } from 'cli/lib/preview-sites';
import { exportBlueprint } from 'cli/lib/blueprint-export';
import {
	deleteSnapshotFromConfig,
	getSnapshotsFromConfig,
	saveSnapshotToConfig,
	updateSnapshotInConfig,
} from 'cli/lib/snapshots';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { LoggerError } from 'cli/logger';
import { mockReportSuccess, mockReportError } from 'cli/tests/test-utils';
import { runCommand } from '../update';

const pluginFile = vi.hoisted( () => ( {
	name: 'wp-content/plugins/wp-studio/wp-studio.php',
	sourcePath: '/studio/php/wp-studio/wp-studio.php',
} ) );
vi.mock( '@studio/common/lib/auth-token', () => ( { readAuthToken: vi.fn() } ) );
vi.mock( 'cli/lib/cli-config/sites', async () => {
	const actual = await vi.importActual( 'cli/lib/cli-config/sites' );
	return {
		...actual,
		getSiteByFolder: vi.fn(),
	};
} );
vi.mock( 'cli/lib/archive' );
vi.mock( 'cli/lib/studio-plugin', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/studio-plugin') >() ),
	prepareStudioPlugin: vi.fn( async () => ( {
		files: [ pluginFile ],
		[ Symbol.asyncDispose ]: async () => undefined,
	} ) ),
} ) );
vi.mock( 'cli/lib/blueprint-export' );
vi.mock( '@studio/common/lib/studio-referral', () => ( {
	requestStudioReferral: vi.fn( async () => {
		throw new Error( 'offline' );
	} ),
} ) );
vi.mock( '@studio/common/lib/site-tracks' );
vi.mock( 'cli/lib/preview-sites' );
vi.mock( 'cli/lib/snapshots' );
vi.mock( 'cli/lib/validation', () => ( {
	validateSiteSize: vi.fn(),
} ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );

vi.mock( 'cli/logger', () => ( {
	Logger: class {
		reportStart = vi.fn();
		reportSuccess = mockReportSuccess;
		reportError = mockReportError;
		reportResult = vi.fn();
		reportWarning = vi.fn();
	},
	LoggerError: class LoggerError extends Error {},
} ) );

vi.mock( 'cli/lib/site-versions', () => ( {
	getSiteVersion: vi.fn().mockResolvedValue( 'version-1' ),
} ) );
vi.mock( 'cli/lib/site-operations', () => ( {
	withSiteOperation: vi.fn( ( _folder: string, _kind: string, fn: () => unknown ) => fn() ),
} ) );

describe( 'Preview Update Command', () => {
	const mockFolder = '/test/folder';
	const mockBasename = 'folder';
	const mockDate = 1234567890;
	const mockArchivePath = path.join( os.tmpdir(), `${ mockBasename }-${ mockDate }.zip` );
	const mockSiteUrl = 'test-preview.wpcomstaging.com';
	const mockShareUrl = `https://${ mockSiteUrl }/?share=abc123`;
	const mockAtomicSiteId = 12345;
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
		expiresIn: 7200,
		expirationTime: mockDate + 7200000,
		email: 'test@example.com',
		displayName: 'Test User',
	};
	const mockSnapshot = {
		url: mockSiteUrl,
		atomicSiteId: mockAtomicSiteId,
		localSiteId: '456',
		date: Date.now(),
		name: 'Test Snapshot',
		userId: 123,
		shareUrl: mockShareUrl,
		allowCopy: true,
	};
	const mockArchiver: Partial< Archiver > = {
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
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ mockSnapshot ] );
		vi.mocked( archiveSiteContent ).mockResolvedValue( mockArchiver as Archiver );
		vi.mocked( buildPreviewSite ).mockResolvedValue( mockPreview );
		vi.mocked( updateSnapshotInConfig ).mockResolvedValue( mockSnapshot );
		vi.mocked( getSiteByFolder ).mockResolvedValue( {
			id: mockSnapshot.localSiteId,
			path: mockFolder,
			name: 'Test Site',
			port: 8080,
			phpVersion: '8.0',
		} );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( 'updates a WordPress.com preview with a push to it', async () => {
		await runCommand( mockFolder, mockSiteUrl, false );

		expect( prepareStudioPlugin ).toHaveBeenCalledWith(
			mockFolder,
			{
				href: expect.stringContaining( 'https://wordpress.studio/' ),
				remixHref: expect.stringContaining(
					'https://wordpress.studio/remix/site/?utm_source=preview-badge'
				),
			},
			expect.stringContaining( 'studio-preview-copy-' )
		);
		expect( archiveSiteContent ).toHaveBeenCalledWith( mockFolder, mockArchivePath, {
			onWpcom: true,
			extraFiles: [ pluginFile ],
		} );
		expect( buildPreviewSite ).toHaveBeenCalledWith(
			mockAuthToken.accessToken,
			mockArchivePath,
			{ siteId: mockAtomicSiteId },
			{ originId: mockSnapshot.localSiteId, liveSiteId: undefined },
			expect.any( Function )
		);
		expect( updateSnapshotInConfig ).toHaveBeenCalledWith(
			mockFolder,
			mockPreview,
			'version-1',
			true
		);
		expect( mockReportSuccess ).toHaveBeenCalledWith(
			`Preview site available at: ${ mockShareUrl }`
		);
	} );

	it( 'stops carrying a copy of the site when the update turns it off', async () => {
		await runCommand( mockFolder, mockSiteUrl, false, undefined, undefined, false );

		expect( exportBlueprint ).not.toHaveBeenCalled();
		expect( prepareStudioPlugin ).toHaveBeenCalledWith( mockFolder, expect.anything(), undefined );
		expect( updateSnapshotInConfig ).toHaveBeenCalledWith(
			mockFolder,
			mockPreview,
			'version-1',
			false
		);
	} );

	it( 'links the badge to WordPress Studio when the copy of the site cannot be built', async () => {
		vi.mocked( exportBlueprint ).mockRejectedValue( new Error( 'no theme' ) );

		await runCommand( mockFolder, mockSiteUrl, false );

		expect( prepareStudioPlugin ).toHaveBeenCalledWith( mockFolder, expect.anything(), undefined );
		expect( archiveSiteContent ).toHaveBeenCalledWith( mockFolder, mockArchivePath, {
			onWpcom: true,
			extraFiles: [ pluginFile ],
		} );
	} );

	it( 'moves a Jurassic Ninja preview to WordPress.com and leaves the old site to expire', async () => {
		const jurassicNinjaHost = 'test-preview.wp.build';
		const jurassicNinjaSnapshot = { ...mockSnapshot, url: jurassicNinjaHost, shareUrl: undefined };
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ jurassicNinjaSnapshot ] );
		const newHost = 'new-preview.wpcomstaging.com';
		const shareUrl = `https://${ newHost }/?share=abc123`;
		const newSnapshot = {
			...mockSnapshot,
			url: newHost,
			atomicSiteId: 999,
			shareUrl,
		};
		const built = { id: 999, name: newHost, url: `https://${ newHost }`, shareUrl };
		vi.mocked( buildPreviewSite ).mockResolvedValue( built );
		vi.mocked( saveSnapshotToConfig ).mockResolvedValue( newSnapshot );

		const result = await runCommand( mockFolder, jurassicNinjaHost, false );

		expect( prepareStudioPlugin ).toHaveBeenCalledWith(
			mockFolder,
			{
				href: expect.stringContaining( 'https://wordpress.studio/' ),
				remixHref: expect.stringContaining(
					'https://wordpress.studio/remix/site/?utm_source=preview-badge'
				),
			},
			expect.stringContaining( 'studio-preview-copy-' )
		);
		expect( archiveSiteContent ).toHaveBeenCalledWith( mockFolder, mockArchivePath, {
			onWpcom: true,
			extraFiles: [ pluginFile ],
		} );
		expect( buildPreviewSite ).toHaveBeenCalledWith(
			mockAuthToken.accessToken,
			mockArchivePath,
			{ name: mockSnapshot.name },
			{ originId: mockSnapshot.localSiteId, liveSiteId: undefined },
			expect.any( Function )
		);
		expect( updateSnapshotInConfig ).not.toHaveBeenCalled();
		expect( saveSnapshotToConfig ).toHaveBeenCalledWith(
			mockFolder,
			built,
			mockAuthToken.id,
			mockSnapshot.name,
			'version-1',
			true
		);
		expect( deleteSnapshotFromConfig ).toHaveBeenCalledWith( jurassicNinjaHost );
		expect( mockReportSuccess ).toHaveBeenCalledWith( expect.stringContaining( 'link changed' ) );
		expect( mockReportSuccess ).toHaveBeenCalledWith( expect.stringContaining( shareUrl ) );
		expect( result ).toBe( newSnapshot );
		expect( mockReportError ).not.toHaveBeenCalled();
		// The preview's site is now the new WordPress.com one.
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_UPDATE,
			expect.objectContaining( { success: true, blog_id: 999 } )
		);
	} );

	it( 'omits blog_id when a Jurassic Ninja preview fails before it moves to WordPress.com', async () => {
		const jurassicNinjaHost = 'test-preview.wp.build';
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [
			{ ...mockSnapshot, url: jurassicNinjaHost, shareUrl: undefined },
		] );
		vi.mocked( buildPreviewSite ).mockRejectedValueOnce( new Error( 'Upload failed' ) );

		await expect( runCommand( mockFolder, jurassicNinjaHost, false ) ).rejects.toThrow();

		const props = vi
			.mocked( recordTracksEvent )
			.mock.calls.find( ( [ event ] ) => event === TRACKS_EVENTS.PREVIEW_SITE_UPDATE )?.[ 1 ];
		expect( props ).toMatchObject( { success: false } );
		expect( props?.blog_id ).toBeUndefined();
	} );

	it( 'records a successful preview_site_update Tracks event', async () => {
		await runCommand( mockFolder, mockSiteUrl, false );

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_UPDATE,
			expect.objectContaining( {
				blog_id: mockAtomicSiteId,
				success: true,
				site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
				preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
				time_ms: expect.any( Number ),
			} )
		);
	} );

	it( 'includes resolved IDs on an update failure', async () => {
		vi.mocked( buildPreviewSite ).mockRejectedValueOnce( new Error( 'Upload failed' ) );
		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow();
		expect( getSiteTracksProps ).toHaveBeenCalledWith( { siteFolder: mockFolder }, mockSnapshot );
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_UPDATE,
			expect.objectContaining( {
				blog_id: mockAtomicSiteId,
				success: false,
				site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
				preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
			} )
		);
	} );

	it( 'omits preview context when the preview cannot be resolved', async () => {
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValueOnce( [] );
		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow();
		expect( getSiteTracksProps ).toHaveBeenCalledWith( { siteFolder: mockFolder }, undefined );
		const props = vi
			.mocked( recordTracksEvent )
			.mock.calls.find( ( [ event ] ) => event === TRACKS_EVENTS.PREVIEW_SITE_UPDATE )?.[ 1 ];
		expect( props ).not.toHaveProperty( 'preview_id' );
	} );

	it( 'preserves a successful operation and its event when ID storage is unavailable', async () => {
		vi.mocked( getSiteTracksProps ).mockResolvedValueOnce( {} );
		await runCommand( mockFolder, mockSiteUrl, false );
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_UPDATE,
			expect.objectContaining( { success: true } )
		);
	} );

	it( 'records a failed preview_site_update Tracks event with a failure_reason', async () => {
		vi.mocked( buildPreviewSite ).mockRejectedValue(
			new LoggerError( 'Failed to upload archive' )
		);

		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow( LoggerError );

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_UPDATE,
			expect.objectContaining( {
				success: false,
				failure_reason: 'upload',
				time_ms: expect.any( Number ),
			} )
		);
	} );

	it( 'should handle authentication errors', async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( null );

		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow( LoggerError );
		expect( archiveSiteContent ).not.toHaveBeenCalled();
	} );

	it( 'should handle snapshot not found errors', async () => {
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow( LoggerError );
		expect( archiveSiteContent ).not.toHaveBeenCalled();
	} );

	it( 'should always clean up archive file even on error', async () => {
		vi.mocked( buildPreviewSite ).mockImplementation( () => {
			throw new LoggerError( 'Upload failed' );
		} );

		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow( LoggerError );

		expect( cleanup ).toHaveBeenCalledWith( mockArchivePath );
	} );

	it( 'should not allow updating an expired preview site', async () => {
		const expiredDate = mockDate - ( DEMO_SITE_EXPIRATION_DAYS + 1 ) * 24 * 60 * 60 * 1000;
		const expiredSnapshot = { ...mockSnapshot, date: expiredDate };
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ expiredSnapshot ] );

		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow( LoggerError );
		expect( archiveSiteContent ).not.toHaveBeenCalled();
	} );

	it( 'should throw error if folder does not match original site and no overwrite flag', async () => {
		vi.mocked( getSiteByFolder ).mockResolvedValueOnce( {
			id: 'different-id',
			path: '/other/path',
			name: 'Other Site',
			port: 8080,
			phpVersion: '8.0',
		} );
		await expect( runCommand( mockFolder, mockSiteUrl, false ) ).rejects.toThrow( LoggerError );
		expect( archiveSiteContent ).not.toHaveBeenCalled();
	} );

	it( 'should allow update if overwrite flag is set even if folder does not match', async () => {
		vi.mocked( getSiteByFolder ).mockResolvedValueOnce( {
			id: 'different-id',
			path: '/other/path',
			name: 'Other Site',
			port: 8080,
			phpVersion: '8.0',
		} );
		await runCommand( mockFolder, mockSiteUrl, true );
		expect( buildPreviewSite ).toHaveBeenCalled();
	} );
} );
