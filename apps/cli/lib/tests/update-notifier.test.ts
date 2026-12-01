/* eslint-disable no-control-regex */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
import { type MockInstance, vi } from 'vitest';
import { setupUpdateNotifier, standaloneUpdateCommand } from 'cli/lib/update-notifier';

vi.mock( '@studio/common/lib/config/store', () => ( {
	updateConfig: vi.fn().mockResolvedValue( undefined ),
	// Reject so the update check finds no cache and exercises the crash-safe path
	// (a failed config read must never throw out of the notifier).
	readConfig: vi.fn().mockRejectedValue( new Error( 'no config in test' ) ),
} ) );

const stripAnsi = ( str: string ) => str.replace( /\u001B\[[0-9;]*m/g, '' );

describe( 'standaloneUpdateCommand', () => {
	it( 'uses the bare installer for a production version (macOS/Linux)', () => {
		expect( standaloneUpdateCommand( '1.11.0', 'darwin' ) ).toBe(
			'curl -fsSL https://wordpress.studio/install.sh | bash'
		);
	} );

	it( 'pins the nightly channel for a dev version', () => {
		expect( standaloneUpdateCommand( '1.12.0-dev81', 'linux' ) ).toBe(
			'curl -fsSL https://wordpress.studio/install.sh | STUDIO_CLI_VERSION=nightly bash'
		);
	} );

	it( 'pins the beta channel for a beta version', () => {
		expect( standaloneUpdateCommand( '2.0.0-beta1', 'darwin' ) ).toBe(
			'curl -fsSL https://wordpress.studio/install.sh | STUDIO_CLI_VERSION=beta bash'
		);
	} );

	it( 'uses the PowerShell installer on Windows', () => {
		expect( standaloneUpdateCommand( '1.11.0', 'win32' ) ).toBe(
			'irm https://wordpress.studio/install.ps1 | iex'
		);
		expect( standaloneUpdateCommand( '1.12.0-dev81', 'win32' ) ).toBe(
			"$env:STUDIO_CLI_VERSION='nightly'; irm https://wordpress.studio/install.ps1 | iex"
		);
	} );
} );

describe( 'setupUpdateNotifier', () => {
	const originalSend = process.send;
	const originalArgv = process.argv;
	let stderrWriteSpy: MockInstance;
	const stderrOutput = () =>
		stripAnsi( stderrWriteSpy.mock.calls.map( ( call ) => String( call[ 0 ] ) ).join( '' ) );

	beforeEach( () => {
		process.send = undefined;
		stderrWriteSpy = vi.spyOn( process.stderr, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		process.send = originalSend;
		process.argv = originalArgv;
		vi.unstubAllGlobals();
		stderrWriteSpy.mockRestore();
		vi.clearAllMocks();
	} );

	it.each( [
		[ 'in IPC mode', 'standalone', () => ( process.send = vi.fn() ) ],
		[
			'when --json is passed',
			'standalone',
			() => ( process.argv = [ ...originalArgv, '--json' ] ),
		],
		[ 'for an embedded build', 'embedded', () => {} ],
	] as const )( 'should not check for updates %s', async ( _, installKind, setup ) => {
		setup();
		const fetchMock = vi.fn();
		vi.stubGlobal( 'fetch', fetchMock );
		await setupUpdateNotifier( '1.0.0', installKind );
		expect( fetchMock ).not.toHaveBeenCalled();
		expect( stderrWriteSpy ).not.toHaveBeenCalled();
	} );

	describe( 'standalone', () => {
		const originalPlatform = process.platform;

		// The banner's install command is OS-specific (curl on unix, irm on Windows), so pin
		// the platform — otherwise these assertions are non-deterministic across the CI matrix
		// (they failed on the Windows runner).
		beforeEach( () => {
			Object.defineProperty( process, 'platform', { value: 'linux', configurable: true } );
		} );

		afterEach( () => {
			Object.defineProperty( process, 'platform', {
				value: originalPlatform,
				configurable: true,
			} );
		} );

		it( 'shows a curl-install banner when the endpoint reports a newer version', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue( {
					ok: true,
					status: 200,
					json: async () => ( { version: '2.0.0' } ),
				} )
			);

			await setupUpdateNotifier( '1.0.0', 'standalone' );

			const output = stderrOutput();
			expect( output ).toContain( '2.0.0' );
			expect( output ).toContain( 'curl -fsSL https://wordpress.studio/install.sh | bash' );
			expect( output ).not.toContain( 'npm update -g wp-studio' );
		} );

		it( 'queries the Studio CLI product with the running platform and version', async () => {
			const fetchMock = vi.fn().mockResolvedValue( {
				ok: true,
				status: 200,
				json: async () => ( { version: '2.0.0' } ),
			} );
			vi.stubGlobal( 'fetch', fetchMock );

			await setupUpdateNotifier( '1.2.3', 'standalone' );

			const requestedUrl = new URL( String( fetchMock.mock.calls[ 0 ]?.[ 0 ] ) );
			expect( requestedUrl.origin + requestedUrl.pathname ).toBe(
				'https://public-api.wordpress.com/wpcom/v2/studio-app/updates'
			);
			expect( requestedUrl.searchParams.get( 'product' ) ).toBe( 'wordpress-com-studio-cli' );
			expect( requestedUrl.searchParams.get( 'version' ) ).toBe( '1.2.3' );
			expect( requestedUrl.searchParams.get( 'platform' ) ).toBe( process.platform );
			expect( requestedUrl.searchParams.get( 'studioArch' ) ).toBe( process.arch );
		} );

		it( 'shows no banner when the endpoint replies 204 (up to date)', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue( {
					ok: true,
					status: 204,
					json: async () => ( {} ),
				} )
			);

			await setupUpdateNotifier( '1.0.0', 'standalone' );

			expect( stderrWriteSpy ).not.toHaveBeenCalled();
		} );

		it( 'shows no banner and does not throw on network failure', async () => {
			vi.stubGlobal( 'fetch', vi.fn().mockRejectedValue( new Error( 'network down' ) ) );

			await expect( setupUpdateNotifier( '1.0.0', 'standalone' ) ).resolves.toBeUndefined();
			expect( stderrWriteSpy ).not.toHaveBeenCalled();
		} );

		it( 'refetches instead of trusting a fresh cache from a different channel', async () => {
			// Nightly cache left in the shared ~/.studio by a prior install; the running CLI is
			// production. The stale 1.12.0-dev131 must not be offered — we refetch (server: 204).
			vi.mocked( readConfig ).mockResolvedValueOnce( {
				cli: { standaloneUpdateCheck: { lastChecked: Date.now(), latestVersion: '1.12.0-dev131' } },
			} as never );
			const fetchMock = vi.fn().mockResolvedValue( {
				ok: true,
				status: 204,
				json: async () => ( {} ),
			} );
			vi.stubGlobal( 'fetch', fetchMock );

			await setupUpdateNotifier( '1.11.0', 'standalone' );

			expect( fetchMock ).toHaveBeenCalled();
			expect( stderrWriteSpy ).not.toHaveBeenCalled();
		} );

		it( 'trusts a fresh same-channel cache without re-fetching', async () => {
			vi.mocked( readConfig ).mockResolvedValueOnce( {
				cli: { standaloneUpdateCheck: { lastChecked: Date.now(), latestVersion: '1.13.0' } },
			} as never );
			const fetchMock = vi.fn();
			vi.stubGlobal( 'fetch', fetchMock );

			await setupUpdateNotifier( '1.11.0', 'standalone' );

			expect( fetchMock ).not.toHaveBeenCalled();
			const output = stderrOutput();
			expect( output ).toContain( '1.13.0' );
		} );
	} );

	// The app's `studio` is a symlink, which Windows runners can't create without privileges.
	describe.skipIf( process.platform === 'win32' )( 'npm', () => {
		let home: string;

		function installDesktopCli( version: string ) {
			const resources = path.join( home, 'Studio.app', 'Contents', 'Resources' );
			fs.mkdirSync( path.join( resources, 'bin' ), { recursive: true } );
			fs.mkdirSync( path.join( resources, 'cli' ) );
			fs.writeFileSync( path.join( resources, 'bin', 'studio-cli.sh' ), '' );
			fs.writeFileSync(
				path.join( resources, 'cli', 'package.json' ),
				JSON.stringify( { version } )
			);
			fs.mkdirSync( path.join( home, '.local', 'bin' ), { recursive: true } );
			fs.symlinkSync(
				path.join( resources, 'bin', 'studio-cli.sh' ),
				path.join( home, '.local', 'bin', 'studio' )
			);
		}

		beforeEach( () => {
			home = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-home-' ) );
			vi.spyOn( os, 'homedir' ).mockReturnValue( home );
		} );

		afterEach( () => {
			vi.mocked( os.homedir ).mockRestore();
			fs.rmSync( home, { recursive: true, force: true } );
		} );

		it( "points to the app's studio when it is newer than this CLI", async () => {
			installDesktopCli( '2.6.0' );

			await setupUpdateNotifier( '2.4.0', 'npm' );

			const output = stderrOutput();
			expect( output ).toContain( '2.4.0 → 2.6.0' );
			expect( output ).toContain( 'npm uninstall -g wp-studio' );
		} );

		it( "offers the npm update when the app's studio is not newer than this CLI", async () => {
			installDesktopCli( '2.4.0' );
			const cache = { cli: { updateCheck: { lastChecked: Date.now(), latestVersion: '2.5.0' } } };
			vi.mocked( readConfig )
				.mockResolvedValueOnce( cache as never )
				.mockResolvedValueOnce( cache as never );

			await setupUpdateNotifier( '2.4.0', 'npm' );

			expect( stderrOutput() ).toContain( 'npm update -g wp-studio' );
		} );
	} );
} );
