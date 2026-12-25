import { readConfig } from '@studio/common/lib/config/store';
import { getSiteEmailDirectory } from '@studio/common/sites/site-email-path';
import { vi } from 'vitest';
import { connectToDaemon, disconnectFromDaemon, listProcesses } from 'cli/lib/daemon-client';
import { SITE_LIST_PUBLIC_FIELDS } from 'cli/lib/site-public-fields';
import { isServerRunning } from 'cli/lib/wordpress-server-manager';
import { mockReportResult } from 'cli/tests/test-utils';
import { runCommand } from '../list';
import type { Config, ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( '@studio/common/lib/config/store' );
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/wordpress-server-manager' );
vi.mock( 'cli/logger', () => ( {
	Logger: class {
		reportStart = vi.fn();
		reportSuccess = vi.fn();
		reportError = vi.fn();
		reportProgress = vi.fn();
		reportWarning = vi.fn();
		reportResult = mockReportResult;
		spinner = {};
		currentAction = null;
	},
	LoggerError: class extends Error {},
} ) );

describe( 'CLI: studio site list', () => {
	const testSites: ConfigSite[] = [
		{
			id: 'site-1',
			name: 'Test Site 1',
			path: '/path/to/site1',
			port: 8080,
			phpVersion: '8.0',
		},
		{
			id: 'site-2',
			name: 'Test Site 2',
			path: '/path/to/site2',
			port: 8081,
			phpVersion: '8.0',
			customDomain: 'my-site.wp.local',
		},
	];

	const mockSites = ( sites: ConfigSite[] ) =>
		vi.mocked( readConfig ).mockResolvedValue( { sites } as Config );

	beforeEach( () => {
		vi.clearAllMocks();

		mockSites( testSites );
		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( listProcesses ).mockResolvedValue( [] );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
	} );

	describe( 'Success Cases', () => {
		it( 'should list sites with json format', async () => {
			const consoleSpy = vi.spyOn( console, 'log' ).mockImplementation( () => {} );

			await runCommand( 'json' );

			const publicSites = [
				{
					id: 'site-1',
					name: 'Test Site 1',
					path: '/path/to/site1',
					port: 8080,
					phpVersion: '8.0',
					url: 'http://localhost:8080',
					emailPath: getSiteEmailDirectory( 'site-1' ),
					phpMyAdminSupported: true,
					running: false,
					state: 'offline',
				},
				{
					id: 'site-2',
					name: 'Test Site 2',
					path: '/path/to/site2',
					port: 8081,
					phpVersion: '8.0',
					customDomain: 'my-site.wp.local',
					url: 'http://my-site.wp.local',
					emailPath: getSiteEmailDirectory( 'site-2' ),
					phpMyAdminSupported: true,
					running: false,
					state: 'offline',
				},
			];
			expect( consoleSpy ).toHaveBeenCalledWith( JSON.stringify( publicSites ) );
			expect( mockReportResult ).toHaveBeenCalledWith( publicSites );
			expect( disconnectFromDaemon ).toHaveBeenCalled();

			consoleSpy.mockRestore();
		} );

		it( 'reports the recovery page URL even for a custom domain without another daemon lookup', async () => {
			mockSites( [
				{ ...testSites[ 1 ], recoveryOwner: 'cli', recoveryError: 'PHP Fatal error' },
			] );
			vi.mocked( listProcesses ).mockResolvedValue( [
				{ name: 'studio-recovery-site-2', status: 'online', pid: 123, pmId: 12 },
			] );
			const log = vi.spyOn( console, 'log' ).mockImplementation( () => {} );
			await runCommand( 'json' );
			expect( listProcesses ).toHaveBeenCalledOnce();
			expect( JSON.parse( log.mock.calls[ 0 ][ 0 ] ) ).toMatchObject( [
				{
					url: 'http://localhost:8081',
					state: 'recovery',
					running: true,
					recoveryError: 'PHP Fatal error',
				},
			] );
		} );

		it( 'prints only public fields in list JSON', async () => {
			const plaintextPassword = 'super-secret-admin-password';
			const encodedPassword = btoa( plaintextPassword );
			mockSites( [
				{
					...testSites[ 0 ],
					adminPassword: encodedPassword,
					// Legacy field from configs written before the runtime switch was removed.
					runtime: 'native-php',
					latestCliPid: 4242,
					// Unknown fields pass through the loose config schema; they must stay hidden.
					futureApiToken: 'FUTURE_TOKEN_VALUE',
				},
			] );

			const consoleSpy = vi.spyOn( console, 'log' ).mockImplementation( () => {} );

			await runCommand( 'json' );

			expect( consoleSpy ).toHaveBeenCalledTimes( 1 );
			const stdout = String( consoleSpy.mock.calls[ 0 ][ 0 ] );
			const parsed = JSON.parse( stdout ) as Array< Record< string, unknown > >;

			expect( parsed ).toHaveLength( 1 );
			expect( parsed[ 0 ] ).toMatchObject( {
				id: 'site-1',
				name: 'Test Site 1',
				path: '/path/to/site1',
				port: 8080,
				phpVersion: '8.0',
				url: 'http://localhost:8080',
				running: false,
			} );
			expect( parsed[ 0 ] ).not.toHaveProperty( 'runtime' );

			for ( const key of Object.keys( parsed[ 0 ] ) ) {
				expect( SITE_LIST_PUBLIC_FIELDS ).toContain( key );
			}
			expect( stdout ).not.toContain( plaintextPassword );
			expect( stdout ).not.toContain( encodedPassword );
			expect( stdout ).not.toContain( 'FUTURE_TOKEN_VALUE' );

			expect( mockReportResult.mock.calls[ 0 ][ 0 ][ 0 ] ).toMatchObject( {
				id: 'site-1',
				adminPassword: encodedPassword,
			} );

			consoleSpy.mockRestore();
		} );

		// Both front ends disable a site's actions on what this reports, so an
		// entry left behind by a crashed process must not survive into the payload.
		it( 'should omit an operation whose owning process is gone', async () => {
			mockSites( [
				{
					...testSites[ 0 ],
					operation: { pid: 0x7ffffffe, kind: 'delete' as const },
				},
			] );

			await runCommand( 'json' );

			expect( mockReportResult.mock.calls[ 0 ][ 0 ][ 0 ].operation ).toBeUndefined();
		} );

		it( 'should output empty json array when no sites found', async () => {
			mockSites( [] );

			await runCommand( 'json' );

			expect( mockReportResult ).toHaveBeenCalledWith( [] );
			expect( disconnectFromDaemon ).toHaveBeenCalled();
		} );
	} );
} );
