import fs from 'fs';
import { vi } from 'vitest';
import { getSiteByFolder, updateSiteLatestCliPid } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { logSiteDetails, openSiteInBrowser, setupCustomDomain } from 'cli/lib/site-utils';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { ProcessDescription } from 'cli/lib/types/process-manager-ipc';
import { isServerRunning, startWordPressServer } from 'cli/lib/wordpress-server-manager';
import { Logger } from 'cli/logger';
import { runCommand } from '../start';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'cli/lib/cli-config/sites', async () => ( {
	...( await vi.importActual( 'cli/lib/cli-config/sites' ) ),
	getSiteByFolder: vi.fn(),
	updateSiteLatestCliPid: vi.fn(),
} ) );
vi.mock( 'cli/lib/daemon-client' );
// Run the command body directly: these suites cover the command, not the
// operation guard (lib/tests/site-operations.test.ts does that). Spreading the real module keeps
// any other export real rather than silently stubbing it.
vi.mock( 'cli/lib/site-operations', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/site-operations') >() ),
	withSiteStart: ( _folder: string, fn: ( signal: AbortSignal ) => unknown ) =>
		fn( new AbortController().signal ),
} ) );
vi.mock( 'cli/lib/site-utils', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/site-utils') >() ),
	logSiteDetails: vi.fn(),
	openSiteInBrowser: vi.fn(),
	setupCustomDomain: vi.fn(),
} ) );
vi.mock( 'cli/lib/wordpress-server-manager' );
vi.mock( 'cli/lib/sqlite-integration' );

describe( 'CLI: studio site start', () => {
	const originalIsTTY = Object.getOwnPropertyDescriptor( process.stdout, 'isTTY' );

	// Simple test data
	const testSite: ConfigSite = {
		id: 'site-1',
		name: 'Test Site',
		path: '/test/site',
		port: 8080,
		phpVersion: '8.0',
		adminUsername: 'admin',
		adminPassword: 'password123',
		status: 'ready',
	};

	const testProcessDescription: ProcessDescription = {
		name: 'test-site',
		pmId: 0,
		pid: 12345,
		status: 'online',
	};

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubEnv( 'STUDIO_SKIP_BROWSER', undefined );
		vi.stubEnv( 'CI', undefined );
		Object.defineProperty( process.stdout, 'isTTY', { configurable: true, value: true } );

		vi.spyOn( fs, 'existsSync' ).mockImplementation( ( file ) => file === testSite.path );
		vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( setupCustomDomain ).mockResolvedValue( undefined );
		vi.mocked( keepSqliteIntegrationUpdated ).mockResolvedValue( undefined );
		vi.mocked( startWordPressServer ).mockResolvedValue( testProcessDescription );
		vi.mocked( updateSiteLatestCliPid ).mockResolvedValue( undefined );
		vi.mocked( logSiteDetails ).mockImplementation( () => {} );
		vi.mocked( openSiteInBrowser ).mockResolvedValue( undefined );
	} );

	afterEach( () => {
		if ( originalIsTTY ) {
			Object.defineProperty( process.stdout, 'isTTY', originalIsTTY );
		} else {
			Reflect.deleteProperty( process.stdout, 'isTTY' );
		}
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	} );

	describe( 'Error Cases', () => {
		it.each( [ 'pulling', 'pull-failed' ] as const )(
			'should refuse to start a site whose status is %s',
			async ( status ) => {
				vi.mocked( getSiteByFolder ).mockResolvedValue( { ...testSite, status } );

				await expect( runCommand( '/test/site' ) ).rejects.toThrow( /not ready to start/ );
				expect( startWordPressServer ).not.toHaveBeenCalled();
				expect( disconnectFromDaemon ).toHaveBeenCalled();
			}
		);

		it( "should leave the disk alone when the site's folder is missing", async () => {
			vi.mocked( fs.existsSync ).mockReturnValue( false );

			await expect( runCommand( '/test/site' ) ).rejects.toThrow( "folder can't be found" );
			expect( keepSqliteIntegrationUpdated ).not.toHaveBeenCalled();
			expect( startWordPressServer ).not.toHaveBeenCalled();
		} );

		it( 'should throw when WordPress server fails to start', async () => {
			vi.mocked( startWordPressServer ).mockRejectedValue( new Error( 'Server start failed' ) );

			await expect( runCommand( '/test/site' ) ).rejects.toThrow(
				'Failed to start WordPress server'
			);
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );

	describe( 'Success Cases', () => {
		it( 'should skip server start if already running', async () => {
			vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );

			await runCommand( '/test/site' );

			expect( startWordPressServer ).not.toHaveBeenCalled();
			expect( setupCustomDomain ).not.toHaveBeenCalled();
			expect( updateSiteLatestCliPid ).toHaveBeenCalledWith(
				testSite.id,
				testProcessDescription.pid
			);
			expect( openSiteInBrowser ).toHaveBeenCalledWith( testSite );
			expect( logSiteDetails ).toHaveBeenCalledWith( testSite );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );

		it( 'opens a freshly started site in the browser in an interactive terminal', async () => {
			await runCommand( '/test/site' );

			expect( startWordPressServer ).toHaveBeenCalled();
			expect( openSiteInBrowser ).toHaveBeenCalledWith( testSite );
		} );

		it.each( [ false, true ] )(
			'skips the browser without a TTY (already running: %s)',
			async ( alreadyRunning ) => {
				Object.defineProperty( process.stdout, 'isTTY', { value: false } );
				if ( alreadyRunning ) {
					vi.mocked( isServerRunning ).mockResolvedValue( testProcessDescription );
				}

				await runCommand( '/test/site' );

				expect( startWordPressServer ).toHaveBeenCalledTimes( alreadyRunning ? 0 : 1 );
				expect( openSiteInBrowser ).not.toHaveBeenCalled();
			}
		);

		it( 'should skip browser when skipBrowser is true', async () => {
			await runCommand( '/test/site', true );

			expect( startWordPressServer ).toHaveBeenCalledWith(
				testSite,
				expect.any( Logger ),
				'start',
				undefined,
				expect.any( AbortSignal )
			);
			expect( openSiteInBrowser ).not.toHaveBeenCalled();
			expect( logSiteDetails ).toHaveBeenCalledWith( testSite );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );
} );
