import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs';
import { deleteAiSessionsForSite } from '@studio/agent/node/sessions/manage';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { arePathsEqual } from '@studio/common/lib/fs-utils';
import trash from 'trash';
import { vi } from 'vitest';
import { cleanupEvalSites } from 'cli/ai/eval-site-cleanup';
import { deleteSiteCertificate } from 'cli/lib/certificate-manager';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon, emitCliEvent } from 'cli/lib/daemon-client';
import { isFrontendRunning, stopFrontendServer } from 'cli/lib/frontend/server';
import { removeDomainFromHosts } from 'cli/lib/hosts-file';
import { deleteSnapshotSite } from 'cli/lib/preview-sites';
import { stopProxyIfNoSitesNeedIt } from 'cli/lib/site-utils';
import { getSnapshotsFromConfig, deleteSnapshotFromConfig } from 'cli/lib/snapshots';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { ProcessDescription } from 'cli/lib/types/process-manager-ipc';
import { isServerRunning, stopWordPressServer } from 'cli/lib/wordpress-server-manager';
import { runCommand, runDeleteCommand } from '../delete';
import type { Config, ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'fs' );
vi.mock( 'cli/lib/preview-sites' );
vi.mock( '@studio/agent/node/sessions/manage' );
vi.mock( import( '@studio/common/lib/auth-token' ), async ( importOriginal ) => ( {
	...( await importOriginal() ),
	readAuthToken: vi.fn(),
} ) );
let config: Pick< Config, 'sites' | 'preferences' >;
vi.mock( '@studio/common/lib/config/store', () => ( {
	readConfig: vi.fn( async () => config ),
	updateConfig: vi.fn( async ( update: ( value: typeof config ) => void ) => update( config ) ),
} ) );
vi.mock( 'cli/lib/cli-config/sites', async () => {
	const actual = await vi.importActual( 'cli/lib/cli-config/sites' );
	return {
		...actual,
		getSiteByFolder: vi.fn(),
	};
} );
vi.mock( 'cli/lib/certificate-manager' );
vi.mock( 'cli/lib/hosts-file' );
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/frontend/server' );
// Run the command body directly: these suites cover the command, not the
// operation guard (lib/tests/site-operations.test.ts does that). Spreading the real module keeps
// any other export real rather than silently stubbing it.
vi.mock( 'cli/lib/site-operations', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/site-operations') >() ),
	withSiteOperation: ( _folder: string, _kind: string, fn: () => unknown ) => fn(),
	withSiteOperations: ( _ids: string[], _kind: string, fn: () => unknown ) => fn(),
} ) );
vi.mock( 'cli/lib/site-utils' );
vi.mock( 'cli/lib/snapshots' );
vi.mock( 'cli/lib/wordpress-server-manager' );
vi.mock( '@studio/common/lib/fs-utils' );
vi.mock( 'trash' );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );

describe( 'CLI: studio site delete', () => {
	const testSiteFolder = '/test/site/path';

	const createTestSite = ( overrides?: Partial< ConfigSite > ): ConfigSite => ( {
		id: 'test-site-id',
		name: 'Test Site',
		path: testSiteFolder,
		port: 8881,
		phpVersion: '8.0',
		...overrides,
	} );

	const testProcessDescription: ProcessDescription = {
		name: 'test-site-id',
		pmId: 0,
		status: 'online',
		pid: 12345,
	};

	const testAuthToken = {
		accessToken: 'test-access-token',
		id: 12345,
		expiresIn: 1209600,
		expirationTime: 1234567890000 + 1209600000,
		email: 'test@example.com',
		displayName: 'Test User',
	};

	const testSnapshot1 = {
		url: 'preview1.wp.build',
		atomicSiteId: 123456,
		localSiteId: 'test-site-id',
		date: 1234567890000,
		name: 'Test Site Preview 1',
		sequence: 1,
		userId: 12345,
	};

	const testSnapshot2 = {
		url: 'preview2.wp.build',
		atomicSiteId: 123457,
		localSiteId: 'test-site-id',
		date: 1234567890000,
		name: 'Test Site Preview 2',
		sequence: 2,
		userId: 12345,
	};

	let testSite: ConfigSite;
	const originalExitCode = process.exitCode;

	it( 'permanently removes only the eval case’s sites root without using Trash', async () => {
		const tempDir = await mkdtemp( path.join( os.tmpdir(), 'studio-eval-delete-' ) );
		try {
			const sitesRoot = await realpath( await mkdtemp( path.join( tempDir, 'case-' ) ) );
			const fixtureName = 'eval-bystander-portfolio';
			const sitePath = path.join( sitesRoot, fixtureName );
			const otherSitePath = path.join( `${ sitesRoot }-other`, fixtureName );
			const otherSiteFile = path.join( otherSitePath, 'keep.txt' );
			await mkdir( sitePath );
			await mkdir( path.join( sitesRoot, 'partially-created-site' ) );
			await mkdir( otherSitePath, { recursive: true } );
			await writeFile( otherSiteFile, 'keep' );
			const linkedSitePath = path.join( sitesRoot, 'linked-site' );
			await symlink( otherSitePath, linkedSitePath, 'junction' );
			const otherSite = createTestSite( { id: 'other-site', path: otherSitePath } );
			const linkedSite = createTestSite( { id: 'linked-site', path: linkedSitePath } );
			config.sites = [
				createTestSite( { path: sitePath, technicalSiteDirectory: otherSitePath } ),
				otherSite,
				linkedSite,
			];

			await cleanupEvalSites( sitesRoot );

			expect( config.sites ).toEqual( [ otherSite, linkedSite ] );
			await expect( stat( sitesRoot ) ).rejects.toMatchObject( { code: 'ENOENT' } );
			await expect( readFile( otherSiteFile, 'utf8' ) ).resolves.toBe( 'keep' );
			expect( trash ).not.toHaveBeenCalled();
		} finally {
			await rm( tempDir, { recursive: true, force: true } );
		}
	} );

	beforeEach( () => {
		vi.clearAllMocks();
		process.exitCode = originalExitCode;

		testSite = createTestSite();

		vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( readAuthToken ).mockResolvedValue( testAuthToken );
		config = { sites: [ testSite ], preferences: {} };
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( stopWordPressServer ).mockResolvedValue( undefined );
		vi.mocked( isFrontendRunning ).mockResolvedValue( undefined );
		vi.mocked( stopFrontendServer ).mockResolvedValue( undefined );
		vi.mocked( removeDomainFromHosts ).mockResolvedValue( undefined );
		vi.mocked( deleteSiteCertificate ).mockReturnValue( true );
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );
		vi.mocked( deleteSnapshotSite ).mockResolvedValue( undefined );
		vi.mocked( deleteSnapshotFromConfig ).mockResolvedValue( undefined );
		vi.mocked( stopProxyIfNoSitesNeedIt ).mockResolvedValue( undefined );
		vi.mocked( arePathsEqual ).mockImplementation( ( a: string, b: string ) => a === b );
		vi.mocked( deleteAiSessionsForSite ).mockResolvedValue( [] );
		vi.spyOn( fs, 'existsSync' ).mockReturnValue( true );
	} );

	afterEach( () => {
		process.exitCode = originalExitCode;
		vi.restoreAllMocks();
	} );

	describe( 'Error Cases', () => {
		it( 'should throw when appdata read fails', async () => {
			vi.mocked( readConfig ).mockRejectedValueOnce( new Error( 'Read failed' ) );

			await expect( runCommand( testSiteFolder ) ).rejects.toThrow();
			expect( connectToDaemon ).not.toHaveBeenCalled();
			expect( disconnectFromDaemon ).not.toHaveBeenCalled();
		} );

		it( 'should throw when site not found in appdata', async () => {
			config.sites = [];

			await expect( runCommand( testSiteFolder ) ).rejects.toThrow(
				'The specified directory is not added to Studio.'
			);
			expect( connectToDaemon ).not.toHaveBeenCalled();
			expect( disconnectFromDaemon ).not.toHaveBeenCalled();
		} );

		it( 'should proceed when readAuthToken returns null', async () => {
			vi.mocked( readAuthToken ).mockResolvedValue( null );
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

			await expect( runCommand( testSiteFolder, false ) ).resolves.not.toThrow();
			expect( config.sites ).toHaveLength( 0 );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );

	describe( 'Success Cases', () => {
		it( 'should delete a running site and stop it first', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

			await runCommand( testSiteFolder, false );

			expect( isServerRunning ).toHaveBeenCalledWith( testSite.id );
			expect( stopWordPressServer ).toHaveBeenCalledWith( testSite.id );
			expect( config.sites ).toHaveLength( 0 );
			expect( stopProxyIfNoSitesNeedIt ).toHaveBeenCalled();
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should delete both the visible site and the technical import directory', async () => {
			testSite = createTestSite( { technicalSiteDirectory: '/test/.studio/imports/site' } );
			vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
			config.sites = [ testSite ];
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );
			vi.spyOn( fs, 'existsSync' ).mockImplementation(
				( filePath ) => filePath === testSiteFolder || filePath === '/test/.studio/imports/site'
			);

			await runCommand( testSiteFolder, true );

			expect( trash ).toHaveBeenCalledWith( [ testSiteFolder, '/test/.studio/imports/site' ] );
		} );

		describe( 'headless sites', () => {
			const containerPath = path.join( '/test', 'headless' );
			const wordpressPath = path.join( containerPath, 'wordpress' );
			const frontendPath = path.join( containerPath, 'frontend' );

			function useHeadlessSite( frontendFolder = frontendPath ) {
				testSite = createTestSite( {
					path: wordpressPath,
					frontend: { path: frontendFolder, kind: 'static', port: 4321 },
				} );
				config = { sites: [ testSite ], preferences: {} };
			}

			function containerHolds( entries: string[] ) {
				vi.spyOn( fs, 'readdirSync' ).mockImplementation( ( ( folder: string ) =>
					folder === containerPath ? entries : [] ) as unknown as typeof fs.readdirSync );
			}

			it( 'stops the frontend before WordPress', async () => {
				useHeadlessSite();
				containerHolds( [ 'wordpress', 'frontend' ] );
				vi.mocked( isFrontendRunning ).mockResolvedValue( {
					...testProcessDescription,
					name: 'studio-frontend-test-site-id',
				} );
				vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

				await runCommand( wordpressPath, false );

				expect( stopFrontendServer ).toHaveBeenCalledWith( testSite.id );
				expect( vi.mocked( stopFrontendServer ).mock.invocationCallOrder[ 0 ] ).toBeLessThan(
					vi.mocked( stopWordPressServer ).mock.invocationCallOrder[ 0 ]
				);
			} );

			it( 'does not stop a frontend that is not running', async () => {
				useHeadlessSite();
				containerHolds( [ 'wordpress', 'frontend' ] );

				await runCommand( wordpressPath, false );

				expect( isFrontendRunning ).toHaveBeenCalledWith( testSite.id );
				expect( stopFrontendServer ).not.toHaveBeenCalled();
			} );

			it( 'trashes the container folder when it holds only the two halves', async () => {
				useHeadlessSite();
				containerHolds( [ 'wordpress', 'frontend', '.DS_Store' ] );

				await runCommand( wordpressPath, true );

				expect( trash ).toHaveBeenCalledWith( [ containerPath ] );
			} );

			it( 'trashes only the two halves when the container holds other files', async () => {
				useHeadlessSite();
				containerHolds( [ 'wordpress', 'frontend', 'notes.txt' ] );

				await runCommand( wordpressPath, true );

				expect( trash ).toHaveBeenCalledWith( [ wordpressPath, frontendPath ] );
			} );

			it( 'trashes a frontend that lives outside the container on its own', async () => {
				const elsewhere = path.join( '/projects', 'my-frontend' );
				useHeadlessSite( elsewhere );
				containerHolds( [ 'wordpress', 'frontend' ] );

				await runCommand( wordpressPath, true );

				expect( trash ).toHaveBeenCalledWith( [ wordpressPath, elsewhere ] );
			} );
		} );

		it( 'should delete associated preview sites', async () => {
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ testSnapshot1, testSnapshot2 ] );

			await runCommand( testSiteFolder );

			expect( getSnapshotsFromConfig ).toHaveBeenCalledWith( testAuthToken.id, testSiteFolder );
			expect( deleteSnapshotSite ).toHaveBeenCalledWith( testSnapshot1, testAuthToken.accessToken );
			expect( deleteSnapshotSite ).toHaveBeenCalledWith( testSnapshot2, testAuthToken.accessToken );
			expect( deleteSnapshotFromConfig ).toHaveBeenCalledWith( testSnapshot1.url );
			expect( deleteSnapshotFromConfig ).toHaveBeenCalledWith( testSnapshot2.url );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should remove custom domain from hosts file if present', async () => {
			testSite = createTestSite( { customDomain: 'example.local' } );
			vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
			config.sites = [ testSite ];
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

			await runCommand( testSiteFolder, false );

			expect( removeDomainFromHosts ).toHaveBeenCalledWith( 'example.local' );
			expect( deleteSnapshotSite ).not.toHaveBeenCalled();
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should delete SSL certificate if custom domain and HTTPS are enabled', async () => {
			testSite = createTestSite( { customDomain: 'example.local', enableHttps: true } );
			vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
			config.sites = [ testSite ];
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

			await runCommand( testSiteFolder, false );

			expect( removeDomainFromHosts ).toHaveBeenCalledWith( 'example.local' );
			expect( deleteSiteCertificate ).toHaveBeenCalledWith( 'example.local' );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should skip file deletion when site directory no longer exists', async () => {
			vi.spyOn( fs, 'existsSync' ).mockReturnValue( false );
			vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

			await runCommand( testSiteFolder, true );

			expect( config.sites ).toHaveLength( 0 );
			expect( trash ).not.toHaveBeenCalled();
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should delete the chat sessions associated with the site', async () => {
			await runCommand( testSiteFolder, false );

			expect( deleteAiSessionsForSite ).toHaveBeenCalledWith( expect.any( String ), {
				id: testSite.id,
				path: testSite.path,
			} );
		} );

		it( 'should proceed when deleting chat sessions fails', async () => {
			vi.mocked( deleteAiSessionsForSite ).mockRejectedValue( new Error( 'delete failed' ) );

			await expect( runCommand( testSiteFolder, true ) ).resolves.not.toThrow();
			expect( trash ).toHaveBeenCalledWith( [ testSiteFolder ] );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should proceed when deleting the email files fails', async () => {
			vi.spyOn( fs, 'rmSync' ).mockImplementation( () => {
				throw Object.assign( new Error( 'resource busy' ), { code: 'EBUSY' } );
			} );

			await expect( runCommand( testSiteFolder, true ) ).resolves.not.toThrow();
			expect( trash ).toHaveBeenCalledWith( [ testSiteFolder ] );
			expect( emitCliEvent ).toHaveBeenCalledWith(
				expect.objectContaining( { event: SITE_EVENTS.DELETED } )
			);
		} );

		it( 'removes the site from sidebar pins and sections', async () => {
			config.preferences.sidebarPins = [ `site:${ testSite.id }`, 'site:other' ];
			const section = { id: 'client', name: 'Client', siteIds: [ 'other' ] };
			config.preferences.sidebarSections = [ { ...section, siteIds: [ testSite.id, 'other' ] } ];

			await runCommand( testSiteFolder, false );

			expect( config.preferences.sidebarPins ).toEqual( [ 'site:other' ] );
			expect( config.preferences.sidebarSections ).toEqual( [ section ] );
		} );

		it( 'should proceed and still emit the deleted event when moving files to trash fails', async () => {
			vi.mocked( trash ).mockRejectedValueOnce( new Error( 'File deletion failed' ) );

			await expect( runCommand( testSiteFolder, true ) ).resolves.not.toThrow();
			expect( config.sites ).toHaveLength( 0 );
			expect( emitCliEvent ).toHaveBeenCalledWith(
				expect.objectContaining( { event: SITE_EVENTS.DELETED } )
			);
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'should report a warning in the result when moving files to trash fails', async () => {
			vi.mocked( trash ).mockRejectedValueOnce( new Error( 'File deletion failed' ) );

			const result = await runDeleteCommand( {
				identities: [ testSiteFolder ],
				deleteFiles: true,
			} );

			expect( result.sites[ 0 ]?.status ).toBe( 'deleted' );
			expect( result.sites[ 0 ]?.warnings?.[ 0 ] ).toContain( testSiteFolder );
		} );

		it( 'should report a warning when the files are still on disk after trashing', async () => {
			const { warnings } = await runCommand( testSiteFolder, true );

			expect( warnings ).toEqual( [ expect.stringContaining( testSiteFolder ) ] );
		} );

		it( 'should not report warnings on a clean delete', async () => {
			vi.mocked( trash ).mockImplementationOnce( async () => {
				vi.spyOn( fs, 'existsSync' ).mockReturnValue( false );
			} );

			const result = await runDeleteCommand( {
				identities: [ testSiteFolder ],
				deleteFiles: true,
			} );

			expect( result.sites[ 0 ]?.status ).toBe( 'deleted' );
			expect( result.sites[ 0 ]?.warnings ).toBeUndefined();
		} );

		it( 'records a site-delete Tracks event with delete_files true when trashing files', async () => {
			await runCommand( testSiteFolder, true );

			expect( recordTracksEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.SITE_DELETE,
				expect.objectContaining( { delete_files: true } )
			);
		} );

		it( 'records a site-delete Tracks event with delete_files false when keeping files', async () => {
			await runCommand( testSiteFolder, false );

			expect( recordTracksEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.SITE_DELETE,
				expect.objectContaining( { delete_files: false } )
			);
		} );
	} );

	describe( 'Batch deletion', () => {
		const createSites = ( count: number ): ConfigSite[] =>
			Array.from( { length: count }, ( _, index ) =>
				createTestSite( {
					id: `site-${ index + 1 }`,
					name: `Site ${ index + 1 }`,
					path: `/test/site/${ index + 1 }`,
					port: 8881 + index,
				} )
			);

		const mockSites = ( sites: ConfigSite[] ) => {
			config.sites = [ ...sites ];
		};

		it( 'deletes nine sites with a single daemon session', async () => {
			const sites = createSites( 9 );
			mockSites( sites );

			const result = await runDeleteCommand( {
				identities: sites.map( ( site ) => site.path ),
			} );

			expect( connectToDaemon ).toHaveBeenCalledTimes( 1 );
			expect( disconnectFromDaemon ).toHaveBeenCalledTimes( 1 );
			expect( config.sites ).toHaveLength( 0 );
			expect( trash ).toHaveBeenCalledTimes( 9 );
			expect( result.sites ).toHaveLength( 9 );
			expect( result.sites.every( ( site ) => site.status === 'deleted' ) ).toBe( true );
			expect( process.exitCode ).toBe( originalExitCode );
		} );

		it( 'resolves site IDs and paths in one invocation', async () => {
			const sites = createSites( 2 );
			mockSites( sites );

			const result = await runDeleteCommand( {
				identities: [ sites[ 0 ].id, sites[ 1 ].path ],
			} );

			expect( connectToDaemon ).toHaveBeenCalledTimes( 1 );
			expect( result.sites.map( ( site ) => site.id ) ).toEqual( [ 'site-1', 'site-2' ] );
			expect( result.sites.every( ( site ) => site.status === 'deleted' ) ).toBe( true );
		} );

		it( 'validates the full set before mutating and skips remaining sites', async () => {
			const sites = createSites( 2 );
			mockSites( sites );

			const result = await runDeleteCommand( {
				identities: [ sites[ 0 ].path, '/missing/site', sites[ 1 ].path ],
			} );

			expect( connectToDaemon ).not.toHaveBeenCalled();
			expect( updateConfig ).not.toHaveBeenCalled();
			expect( trash ).not.toHaveBeenCalled();
			expect( result.sites ).toEqual( [
				expect.objectContaining( {
					path: sites[ 0 ].path,
					status: 'skipped',
				} ),
				expect.objectContaining( {
					identity: '/missing/site',
					status: 'failed',
					error: 'The specified directory is not added to Studio.',
				} ),
				expect.objectContaining( {
					path: sites[ 1 ].path,
					status: 'skipped',
				} ),
			] );
			expect( process.exitCode ).toBe( 1 );
		} );

		it( 'rejects duplicate identities before mutating', async () => {
			mockSites( [ testSite ] );

			const result = await runDeleteCommand( {
				identities: [ testSite.path, testSite.id ],
			} );

			expect( connectToDaemon ).not.toHaveBeenCalled();
			expect( trash ).not.toHaveBeenCalled();
			expect( result.sites.map( ( site ) => site.status ) ).toEqual( [ 'skipped', 'failed' ] );
			expect( result.sites[ 1 ]?.error ).toBe( 'The same site was specified more than once.' );
			expect( process.exitCode ).toBe( 1 );
		} );

		it( 'continues after a per-site mutation failure and keeps completed evidence', async () => {
			const sites = createSites( 3 );
			mockSites( sites );
			// Fails after the config write, so the middle site is left partially mutated —
			// removed from the config but never announced as deleted.
			vi.mocked( emitCliEvent )
				.mockResolvedValueOnce( undefined )
				.mockRejectedValueOnce( new Error( 'Daemon event failed' ) )
				.mockResolvedValueOnce( undefined );

			const result = await runDeleteCommand( {
				identities: sites.map( ( site ) => site.path ),
			} );

			expect( connectToDaemon ).toHaveBeenCalledTimes( 1 );
			expect( disconnectFromDaemon ).toHaveBeenCalledTimes( 1 );
			expect( config.sites ).toHaveLength( 0 );
			expect( result.sites.map( ( site ) => site.status ) ).toEqual( [
				'deleted',
				'failed',
				'deleted',
			] );
			expect( result.sites[ 1 ]?.error ).toBe( 'Daemon event failed' );
			expect( process.exitCode ).toBe( 1 );
		} );

		it( 'previews selected sites and file paths without starting the daemon', async () => {
			const sites = [
				createTestSite( {
					id: 'site-1',
					name: 'Site 1',
					path: '/test/site/1',
					technicalSiteDirectory: '/test/.studio/imports/1',
				} ),
				createTestSite( {
					id: 'site-2',
					name: 'Site 2',
					path: '/test/site/2',
				} ),
			];
			mockSites( sites );
			vi.spyOn( fs, 'existsSync' ).mockImplementation(
				( filePath ) =>
					filePath === '/test/site/1' ||
					filePath === '/test/.studio/imports/1' ||
					filePath === '/test/site/2'
			);

			const result = await runDeleteCommand( {
				identities: sites.map( ( site ) => site.path ),
				dryRun: true,
				format: 'json',
			} );

			expect( connectToDaemon ).not.toHaveBeenCalled();
			expect( updateConfig ).not.toHaveBeenCalled();
			expect( trash ).not.toHaveBeenCalled();
			expect( result ).toEqual( {
				dryRun: true,
				deleteFiles: true,
				sites: [
					{
						identity: '/test/site/1',
						status: 'selected',
						id: 'site-1',
						name: 'Site 1',
						path: '/test/site/1',
						filePaths: [ '/test/site/1', '/test/.studio/imports/1' ],
					},
					{
						identity: '/test/site/2',
						status: 'selected',
						id: 'site-2',
						name: 'Site 2',
						path: '/test/site/2',
						filePaths: [ '/test/site/2' ],
					},
				],
			} );
		} );

		it( 'emits machine-readable per-site outcomes', async () => {
			const sites = createSites( 2 );
			mockSites( sites );
			const consoleSpy = vi.spyOn( console, 'log' ).mockImplementation( () => {} );

			const result = await runDeleteCommand( {
				identities: sites.map( ( site ) => site.path ),
				format: 'json',
			} );

			expect( result.sites.map( ( site ) => site.status ) ).toEqual( [ 'deleted', 'deleted' ] );
			expect( consoleSpy ).toHaveBeenCalledWith( JSON.stringify( result ) );
			consoleSpy.mockRestore();
		} );
	} );
} );
