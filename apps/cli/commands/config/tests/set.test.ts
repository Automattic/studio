import { updateConfig } from '@studio/common/lib/config/store';
import { getDomainNameValidationError } from '@studio/common/lib/domains';
import { arePathsEqual, pathExists, recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import { encodePassword } from '@studio/common/lib/passwords';
import { isPortFree } from '@studio/common/lib/port-finder';
import { vi } from 'vitest';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { getWordPressVersionPath } from 'cli/lib/dependency-management/paths';
import { downloadWordPress } from 'cli/lib/dependency-management/wordpress';
import { updateDomainInHosts } from 'cli/lib/hosts-file';
import { runWpCliCommand, WpCliResponse } from 'cli/lib/run-wp-cli-command';
import {
	backUpSiteDatabase,
	discardSiteDatabaseBackup,
	migrateSiteAddress,
	restoreSiteDatabase,
} from 'cli/lib/site-address-migration';
import { setupCustomDomain } from 'cli/lib/site-utils';
import { ProcessDescription } from 'cli/lib/types/process-manager-ipc';
import {
	isServerRunning,
	startWordPressServer,
	stopWordPressServer,
} from 'cli/lib/wordpress-server-manager';
import { runCommand } from '../set';
import type { Config, ConfigSite } from '@studio/common/lib/config/schema';

const store = vi.hoisted( () => ( { config: { sites: [] } as Pick< Config, 'sites' > } ) );
vi.mock( '@studio/common/lib/config/store', () => ( {
	readConfig: vi.fn( async () => structuredClone( store.config ) ),
	updateConfig: vi.fn( async ( update: ( config: Config ) => unknown ) => {
		const draft = structuredClone( store.config ) as Config;
		const result = await update( draft );
		store.config = draft;
		return result;
	} ),
} ) );

vi.mock( '@studio/common/lib/domains' );
vi.mock( '@studio/common/lib/port-finder' );
vi.mock( '@studio/common/lib/fs-utils', async () => {
	const actual = await vi.importActual( '@studio/common/lib/fs-utils' );
	return {
		...actual,
		arePathsEqual: vi.fn(),
		pathExists: vi.fn(),
		recursiveCopyDirectory: vi.fn(),
	};
} );
vi.mock( 'cli/lib/cli-config/sites', async () => {
	const actual = await vi.importActual( 'cli/lib/cli-config/sites' );
	return {
		...actual,
		getSiteByFolder: vi.fn(),
		updateSiteLatestCliPid: vi.fn().mockResolvedValue( undefined ),
	};
} );
vi.mock( 'cli/lib/certificate-manager' );
vi.mock( 'cli/lib/dependency-management/paths' );
vi.mock( 'cli/lib/dependency-management/wordpress' );
vi.mock( 'cli/lib/hosts-file' );
vi.mock( 'cli/lib/daemon-client' );
// Run the command body directly: this suite covers the command, not the
// operation guard (lib/tests/site-operations.test.ts does that). Spreading the real module keeps
// any other export real rather than silently stubbing it.
vi.mock( 'cli/lib/site-operations', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/site-operations') >() ),
	markSiteRestarting: vi.fn(),
	withSiteOperation: vi.fn( ( _folder: string, _kind: string, fn: () => unknown ) => fn() ),
} ) );
vi.mock( 'cli/lib/run-wp-cli-command' );
vi.mock( 'cli/lib/site-address-migration' );
vi.mock( 'cli/lib/site-utils' );
vi.mock( 'cli/lib/wordpress-server-manager' );

describe( 'CLI: studio config set', () => {
	const testSitePath = '/test/site';

	const getTestSite = (): ConfigSite => ( {
		id: 'site-1',
		name: 'Test Site',
		path: testSitePath,
		port: 8080,
		phpVersion: '8.0',
		adminUsername: 'admin',
		adminPassword: 'password123',
	} );

	const getTestSiteWithDomain = (): ConfigSite => ( {
		...getTestSite(),
		customDomain: 'test.local',
		enableHttps: false,
	} );

	const savedSite = () => store.config.sites[ 0 ];

	const testProcessDescription: ProcessDescription = {
		name: 'test-site',
		pmId: 0,
		status: 'online',
		pid: 12345,
	};

	// Defaults to a site that has been started: WordPress is installed, so both exist.
	const mockSiteFiles = ( { wpConfig = true, database = true } = {} ) => {
		vi.mocked( pathExists ).mockImplementation( async ( filePath: string ) =>
			filePath.endsWith( 'wp-config.php' ) ? wpConfig : database
		);
	};

	beforeEach( () => {
		vi.clearAllMocks();
		mockSiteFiles();
		vi.mocked( getWordPressVersionPath ).mockImplementation(
			( version ) => `/wp-versions/${ version }`
		);

		vi.mocked( arePathsEqual ).mockReturnValue( true );
		vi.mocked( getSiteByFolder ).mockResolvedValue( getTestSite() );
		store.config = { sites: [ getTestSite() ] };
		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( startWordPressServer ).mockResolvedValue( testProcessDescription );
		vi.mocked( stopWordPressServer ).mockResolvedValue( undefined );
		vi.mocked( updateDomainInHosts ).mockResolvedValue( undefined );
		vi.mocked( setupCustomDomain ).mockResolvedValue( undefined );
		vi.mocked( isPortFree ).mockResolvedValue( true );
		vi.mocked( getDomainNameValidationError ).mockReturnValue( '' );
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	} );

	describe( 'Validation', () => {
		it( 'should throw when no options provided', async () => {
			await expect( runCommand( testSitePath, {} ) ).rejects.toThrow(
				'At least one option (--name, --port, --domain, --https, --php, --wp, --file-access, --xdebug, --php-workers, --admin-username, --admin-password, --admin-email, --debug-log, --debug-display, --script-debug, --environment-type) is required.'
			);
		} );

		it( 'should throw when name is empty', async () => {
			await expect( runCommand( testSitePath, { name: '   ' } ) ).rejects.toThrow(
				'Site name cannot be empty.'
			);
		} );

		it( 'should throw when domain validation fails', async () => {
			vi.mocked( getDomainNameValidationError ).mockReturnValue( 'Invalid domain' );

			await expect( runCommand( testSitePath, { domain: 'invalid' } ) ).rejects.toThrow(
				'Invalid domain'
			);
		} );

		it( 'should throw when enabling HTTPS without domain', async () => {
			await expect( runCommand( testSitePath, { https: true } ) ).rejects.toThrow(
				'HTTPS requires a custom domain. Use --domain to set one.'
			);
		} );

		it( 'should throw when no actual changes would be made', async () => {
			// Site already has name 'Test Site' and phpVersion '8.0'
			await expect( runCommand( testSitePath, { name: 'Test Site' } ) ).rejects.toThrow(
				'No changes to apply. The site already has the specified settings.'
			);
		} );

		// Validation runs before the operation is recorded, so a rejected
		// edit neither writes the config nor briefly blocks the site.
		it( 'should reject an invalid edit without claiming the site', async () => {
			const { withSiteOperation } = await import( 'cli/lib/site-operations' );

			await expect( runCommand( testSitePath, { php: '8.1' } ) ).rejects.toThrow();

			expect( withSiteOperation ).not.toHaveBeenCalled();
		} );

		it( 'should throw when PHP version is not supported', async () => {
			await expect( runCommand( testSitePath, { php: '8.1' } ) ).rejects.toThrow(
				'PHP 8.1 is not supported. Supported versions: 8.5, 8.4, 8.3, 8.2.'
			);

			expect( updateConfig ).not.toHaveBeenCalled();
		} );

		it( 'should allow enabling HTTPS when domain is being set', async () => {
			await runCommand( testSitePath, { domain: 'new.local', https: true } );

			expect( savedSite().customDomain ).toBe( 'new.local' );
			expect( savedSite().enableHttps ).toBe( true );
		} );

		it( 'should allow enabling HTTPS when site already has domain', async () => {
			const siteWithDomain = getTestSiteWithDomain();
			vi.mocked( getSiteByFolder ).mockResolvedValue( siteWithDomain );
			store.config = { sites: [ siteWithDomain ] };

			await runCommand( testSitePath, { https: true } );

			expect( savedSite().enableHttps ).toBe( true );
		} );
	} );

	describe( 'Port changes', () => {
		it.each( [ 80, 1023, 9010.5, 65536 ] )( 'rejects invalid port %s', async ( port ) => {
			await expect( runCommand( testSitePath, { port } ) ).rejects.toThrow(
				'Enter a whole number from 1024 to 65535.'
			);
			expect( updateConfig ).not.toHaveBeenCalled();
		} );

		it( 'rejects a browser-blocked port before editing a localhost site', async () => {
			await expect( runCommand( testSitePath, { port: 6000 } ) ).rejects.toThrow(
				'Browsers block this port. Choose a different port.'
			);
			expect( updateConfig ).not.toHaveBeenCalled();
		} );

		it( 'rejects a port assigned to another site, even if its server is stopped', async () => {
			store.config.sites.push( {
				...getTestSite(),
				id: 'site-2',
				name: 'Second site',
				port: 9010,
			} );
			await expect( runCommand( testSitePath, { port: 9010 } ) ).rejects.toThrow(
				'Port 9010 is already assigned to “Second site”.'
			);
			expect( isPortFree ).not.toHaveBeenCalled();
			expect( savedSite().port ).toBe( 8080 );
		} );

		it( 'moves a running custom-domain site while keeping its public address', async () => {
			const site = { ...getTestSiteWithDomain(), enableHttps: true };
			vi.mocked( getSiteByFolder ).mockResolvedValue( site );
			store.config.sites = [ site ];
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { port: 9010 } );

			expect( savedSite() ).toMatchObject( {
				port: 9010,
				customDomain: 'test.local',
				enableHttps: true,
			} );
			expect( setupCustomDomain ).toHaveBeenCalledWith(
				expect.objectContaining( { customDomain: 'test.local', port: 9010, enableHttps: true } ),
				expect.anything(),
				{ skipHostsUpdate: true }
			);
			expect( startWordPressServer ).toHaveBeenCalledWith(
				expect.objectContaining( { port: 9010 } ),
				expect.anything(),
				'config'
			);
			expect( backUpSiteDatabase ).not.toHaveBeenCalled();
		} );

		it( 'restores links and restarts on the old port when the new server fails', async () => {
			vi.mocked( backUpSiteDatabase ).mockResolvedValueOnce( { folder: '/backup' } );
			vi.mocked( discardSiteDatabaseBackup ).mockResolvedValue( undefined );
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
			vi.mocked( startWordPressServer ).mockRejectedValueOnce( new Error( 'Could not start' ) );

			await expect( runCommand( testSitePath, { port: 9010 } ) ).rejects.toThrow(
				'Could not start'
			);

			expect( migrateSiteAddress ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 'site-1' } ),
				'http://localhost:8080',
				'http://localhost:9010'
			);
			expect( restoreSiteDatabase ).toHaveBeenCalledWith( expect.anything(), {
				folder: '/backup',
			} );
			expect( discardSiteDatabaseBackup ).toHaveBeenCalledWith( { folder: '/backup' } );
			expect( savedSite().pendingPortChange ).toBeUndefined();
			expect( savedSite().port ).toBe( 8080 );
			expect( startWordPressServer ).toHaveBeenLastCalledWith(
				expect.objectContaining( { port: 8080 } ),
				expect.anything(),
				'config'
			);
		} );
		it( 'restores the old host and settings when a combined change fails to start', async () => {
			vi.mocked( backUpSiteDatabase ).mockResolvedValueOnce( { folder: '/backup' } );
			vi.mocked( discardSiteDatabaseBackup ).mockResolvedValue( undefined );
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
			vi.mocked( startWordPressServer ).mockRejectedValueOnce( new Error( 'Could not start' ) );

			await expect(
				runCommand( testSitePath, { port: 9010, domain: 'example.local', https: true } )
			).rejects.toThrow( 'Could not start' );

			expect( updateDomainInHosts ).toHaveBeenNthCalledWith( 1, undefined, 'example.local', 9010 );
			expect( updateDomainInHosts ).toHaveBeenNthCalledWith( 2, 'example.local', undefined, 8080 );
			expect( savedSite() ).toEqual( getTestSite() );
			expect( startWordPressServer ).toHaveBeenLastCalledWith(
				getTestSite(),
				expect.anything(),
				'config'
			);
		} );

		it( 'restores a recorded backup before accepting a different port', async () => {
			const backup = { folder: '/backup' };
			savedSite().pendingPortChange = { wasRunning: false, database: backup };
			vi.mocked( getSiteByFolder ).mockImplementation( async () => structuredClone( savedSite() ) );
			vi.mocked( backUpSiteDatabase ).mockResolvedValueOnce( { folder: '/new-backup' } );
			vi.mocked( discardSiteDatabaseBackup ).mockResolvedValue( undefined );

			await runCommand( testSitePath, { port: 9011 } );

			expect( restoreSiteDatabase ).toHaveBeenCalledWith( expect.anything(), backup );
			expect( restoreSiteDatabase ).toHaveBeenCalledBefore( vi.mocked( migrateSiteAddress ) );
			expect( savedSite().port ).toBe( 9011 );
			expect( savedSite().pendingPortChange ).toBeUndefined();
		} );
	} );

	describe( 'Name changes', () => {
		it( 'should update site name without restart', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { name: 'New Name' } );

			expect( savedSite().name ).toBe( 'New Name' );
			expect( stopWordPressServer ).not.toHaveBeenCalled();
			expect( startWordPressServer ).not.toHaveBeenCalled();
		} );
	} );

	describe( 'Domain changes', () => {
		it( 'should update domain and hosts file', async () => {
			await runCommand( testSitePath, { domain: 'new.local' } );

			expect( savedSite().customDomain ).toBe( 'new.local' );
			expect( updateDomainInHosts ).toHaveBeenCalledWith( undefined, 'new.local', 8080 );
		} );
	} );

	describe( 'PHP version changes', () => {
		it( 'should update PHP version', async () => {
			await runCommand( testSitePath, { php: '8.2' } );

			expect( savedSite().phpVersion ).toBe( '8.2' );
			expect( stopWordPressServer ).not.toHaveBeenCalled();
			expect( startWordPressServer ).not.toHaveBeenCalled();
		} );

		it( 'should restart running site when PHP version changes', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { php: '8.2' } );

			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( startWordPressServer ).toHaveBeenCalled();
		} );
	} );

	describe( 'WordPress version changes', () => {
		beforeEach( () => {
			const mockResponse: Partial< WpCliResponse > = {
				exitCode: Promise.resolve( 0 ),
			};
			vi.mocked( runWpCliCommand ).mockResolvedValue( {
				response: mockResponse as WpCliResponse,
				[ Symbol.dispose ]: vi.fn().mockResolvedValue( undefined ),
			} );
		} );

		it( 'should run WP-CLI to update WordPress version', async () => {
			await runCommand( testSitePath, { wp: '6.7' } );

			expect( runWpCliCommand ).toHaveBeenCalledWith(
				expect.objectContaining( { path: testSitePath, phpVersion: '8.0' } ),
				expect.arrayContaining( [ 'core', 'update' ] )
			);
		} );

		it( 'should stop server before WP-CLI when running', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { wp: '6.7' } );

			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( runWpCliCommand ).toHaveBeenCalled();
			expect( startWordPressServer ).toHaveBeenCalled();
		} );

		const mockWpCliFailure = ( { stdout = '', stderr = '' } = {} ) => {
			const mockResponse: Partial< WpCliResponse > = {
				exitCode: Promise.resolve( 1 ),
				stdoutText: Promise.resolve( stdout ),
				stderrText: Promise.resolve( stderr ),
			};
			vi.mocked( runWpCliCommand ).mockResolvedValue( {
				response: mockResponse as WpCliResponse,
				[ Symbol.dispose ]: vi.fn().mockResolvedValue( undefined ),
			} );
		};

		it( 'should throw when WP-CLI fails', async () => {
			mockWpCliFailure();

			await expect( runCommand( testSitePath, { wp: '6.7' } ) ).rejects.toThrow(
				/^Failed to update WordPress version to 6\.7$/
			);
		} );

		it( 'should include the WP-CLI error when it fails', async () => {
			vi.spyOn( console, 'error' ).mockImplementation( () => {} );
			mockWpCliFailure( {
				stderr: 'Deprecated: noise\nError: Download failed.\n',
			} );

			await expect( runCommand( testSitePath, { wp: '6.7' } ) ).rejects.toThrow(
				'Failed to update WordPress version to 6.7: Error: Download failed.'
			);
		} );

		it( 'should fall back to stdout when WP-CLI prints nothing to stderr', async () => {
			vi.spyOn( console, 'error' ).mockImplementation( () => {} );
			mockWpCliFailure( { stdout: 'Error establishing a database connection' } );

			await expect( runCommand( testSitePath, { wp: '6.7' } ) ).rejects.toThrow(
				'Failed to update WordPress version to 6.7: Error establishing a database connection'
			);
		} );

		it( 'should copy the WordPress files instead of running WP-CLI on a never-started site', async () => {
			mockSiteFiles( { wpConfig: false, database: false } );

			await runCommand( testSitePath, { wp: '6.7' } );

			expect( runWpCliCommand ).not.toHaveBeenCalled();
			expect( downloadWordPress ).toHaveBeenCalledWith( '6.7' );
			expect( recursiveCopyDirectory ).toHaveBeenCalledWith( '/wp-versions/6.7', testSitePath );
			expect( savedSite() ).toMatchObject( { isWpAutoUpdating: false } );
		} );

		it( 'should still run WP-CLI when wp-config.php is missing but a database exists', async () => {
			mockSiteFiles( { wpConfig: false, database: true } );

			await runCommand( testSitePath, { wp: '6.7' } );

			expect( runWpCliCommand ).toHaveBeenCalled();
			expect( recursiveCopyDirectory ).not.toHaveBeenCalled();
		} );

		it( 'should update isWpAutoUpdating to false when using specific version', async () => {
			await runCommand( testSitePath, { wp: '6.8' } );

			expect( savedSite() ).toMatchObject( { isWpAutoUpdating: false } );
		} );
	} );

	describe( 'File access changes', () => {
		it( 'should update file access', async () => {
			await runCommand( testSitePath, { fileAccess: 'all-files' } );

			expect( savedSite() ).toMatchObject( { fileAccess: 'all-files' } );
		} );

		it( 'should restart a running site when the file access changes', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { fileAccess: 'all-files' } );

			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( startWordPressServer ).toHaveBeenCalled();
		} );

		it( 'should report no changes when the file access matches the default', async () => {
			await expect( runCommand( testSitePath, { fileAccess: 'site-directory' } ) ).rejects.toThrow(
				'No changes to apply. The site already has the specified settings.'
			);
		} );

		it( 'should save the PHP worker count and restart a running site', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { phpWorkers: 8 } );

			expect( savedSite() ).toMatchObject( { phpWorkers: 8 } );
			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( startWordPressServer ).toHaveBeenCalled();
		} );

		it.each( [
			[ 4, 'No changes to apply. The site already has the specified settings.' ],
			[ 0, 'PHP workers must be a whole number from 1 to 64.' ],
			[ 65, 'PHP workers must be a whole number from 1 to 64.' ],
			[ 2.5, 'PHP workers must be a whole number from 1 to 64.' ],
			[ NaN, 'PHP workers must be a whole number from 1 to 64.' ],
		] )( 'should reject %s PHP workers', async ( phpWorkers, message ) => {
			await expect( runCommand( testSitePath, { phpWorkers } ) ).rejects.toThrow( message );
			expect( updateConfig ).not.toHaveBeenCalled();
		} );
	} );

	describe( 'Multiple options', () => {
		it( 'should apply multiple changes at once', async () => {
			await runCommand( testSitePath, {
				name: 'New Name',
				domain: 'new.local',
				php: '8.2',
			} );

			expect( savedSite().name ).toBe( 'New Name' );
			expect( savedSite().customDomain ).toBe( 'new.local' );
			expect( savedSite().phpVersion ).toBe( '8.2' );
		} );

		it( 'should only restart once when multiple changes need restart', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, {
				domain: 'new.local',
				php: '8.2',
			} );

			// Should stop once and start once
			expect( stopWordPressServer ).toHaveBeenCalledTimes( 1 );
			expect( startWordPressServer ).toHaveBeenCalledTimes( 1 );
		} );
	} );

	describe( 'Xdebug changes', () => {
		it.each( [ false, true ] )( 'enables xdebug independently (running: %s)', async ( running ) => {
			const testSite = getTestSite();
			const otherSite = {
				...getTestSite(),
				id: 'site-2',
				name: 'Other Site',
				path: '/other/site',
				enableXdebug: true,
			};
			vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
			vi.mocked( isServerRunning ).mockResolvedValue(
				running ? testProcessDescription : undefined
			);
			store.config = { sites: [ testSite, otherSite ] };

			await runCommand( testSitePath, { xdebug: true } );

			expect( savedSite().enableXdebug ).toBe( true );
			expect( store.config.sites[ 1 ] ).toEqual( otherSite );
			if ( running ) {
				expect( stopWordPressServer ).toHaveBeenCalledExactlyOnceWith( testSite.id );
				expect( startWordPressServer ).toHaveBeenCalledTimes( 1 );
			} else {
				expect( stopWordPressServer ).not.toHaveBeenCalled();
				expect( startWordPressServer ).not.toHaveBeenCalled();
			}
		} );

		it( 'should update xdebug setting without restart when site is stopped', async () => {
			await runCommand( testSitePath, { xdebug: true } );

			expect( savedSite().enableXdebug ).toBe( true );
			expect( stopWordPressServer ).not.toHaveBeenCalled();
			expect( startWordPressServer ).not.toHaveBeenCalled();
		} );

		it( 'should disable xdebug', async () => {
			const siteWithXdebug = { ...getTestSite(), enableXdebug: true };
			const otherSite = { ...getTestSite(), id: 'site-2', enableXdebug: true };
			vi.mocked( getSiteByFolder ).mockResolvedValue( siteWithXdebug );
			store.config = { sites: [ siteWithXdebug, otherSite ] };

			await runCommand( testSitePath, { xdebug: false } );

			expect( savedSite().enableXdebug ).toBe( false );
			expect( store.config.sites[ 1 ] ).toEqual( otherSite );
		} );
	} );

	describe( 'Admin credential changes', () => {
		it( 'should update admin username and restart running site', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { adminUsername: 'newadmin' } );

			expect( savedSite().adminUsername ).toBe( 'newadmin' );
			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( startWordPressServer ).toHaveBeenCalled();
		} );

		it( 'should update admin password and restart running site', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { adminPassword: 'newpass123' } );

			expect( savedSite().adminPassword ).toBe( encodePassword( 'newpass123' ) );
			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( startWordPressServer ).toHaveBeenCalled();
		} );

		it.each( [
			[ { adminUsername: '  ' }, 'Admin username cannot be empty.' ],
			[
				{ adminUsername: 'bad user!' },
				'Username can only contain letters, numbers, and _.@- characters',
			],
			[ { adminUsername: 'a'.repeat( 61 ) }, 'Username must be 60 characters or fewer.' ],
			[ { adminPassword: '  ' }, 'Admin password cannot be empty.' ],
			[ { adminUsername: 'admin' }, 'No changes to apply.' ],
		] )( 'should reject the credentials %o', async ( options, message ) => {
			await expect( runCommand( testSitePath, options ) ).rejects.toThrow( message );
		} );

		it( 'should restore the previous credentials and restart when applying them fails', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
			vi.mocked( startWordPressServer )
				.mockRejectedValueOnce( new Error( 'Sorry, that email address is already used!' ) )
				.mockResolvedValueOnce( testProcessDescription );

			await expect( runCommand( testSitePath, { adminUsername: 'newadmin' } ) ).rejects.toThrow(
				'Failed to update the admin credentials. The previous credentials were restored.'
			);

			expect( savedSite().adminUsername ).toBe( 'admin' );
			expect( savedSite().adminPassword ).toBe( 'password123' );
			expect( startWordPressServer ).toHaveBeenCalledTimes( 2 );
			expect( vi.mocked( startWordPressServer ).mock.calls[ 1 ][ 0 ].adminUsername ).toBe(
				'admin'
			);
		} );

		it( 'should not touch credentials when a restart without credential changes fails', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
			vi.mocked( startWordPressServer ).mockRejectedValueOnce( new Error( 'Port unavailable' ) );

			await expect( runCommand( testSitePath, { php: '8.2' } ) ).rejects.toThrow(
				'Port unavailable'
			);

			expect( updateConfig ).toHaveBeenCalledTimes( 1 );
			expect( startWordPressServer ).toHaveBeenCalledTimes( 1 );
		} );

		it( 'should update both credentials at once', async () => {
			await runCommand( testSitePath, { adminUsername: 'newadmin', adminPassword: 'newpass' } );

			expect( savedSite().adminUsername ).toBe( 'newadmin' );
			expect( savedSite().adminPassword ).toBe( encodePassword( 'newpass' ) );
		} );
	} );

	describe( 'Admin email changes', () => {
		it( 'should update admin email and restart running site', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( testSitePath, { adminEmail: 'test@example.com' } );

			expect( savedSite().adminEmail ).toBe( 'test@example.com' );
			expect( stopWordPressServer ).toHaveBeenCalledWith( 'site-1' );
			expect( startWordPressServer ).toHaveBeenCalled();
		} );

		it( 'should ignore whitespace-only admin email', async () => {
			await runCommand( testSitePath, { adminEmail: '  ', name: 'New Name' } );
			expect( savedSite().adminEmail ).toBeUndefined();
			expect( savedSite().name ).toBe( 'New Name' );
		} );

		it( 'should throw when admin email is invalid', async () => {
			await expect( runCommand( testSitePath, { adminEmail: 'notanemail' } ) ).rejects.toThrow(
				'Please enter a valid email address.'
			);
		} );
	} );

	describe( 'Error handling', () => {
		it( 'should throw when site not found', async () => {
			vi.mocked( getSiteByFolder ).mockRejectedValue( new Error( 'Site not found' ) );

			await expect( runCommand( testSitePath, { name: 'New Name' } ) ).rejects.toThrow(
				'Site not found'
			);
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );
} );
