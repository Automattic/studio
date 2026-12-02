import { execFile } from 'child_process';
import { chromium } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	buildChromiumLaunchAttempts,
	ensurePlaywrightChromiumInstalled,
} from '@studio/agent/node/browser-utils';
import { withTimeout } from '@studio/agent/node/tools/utils';

vi.mock( 'playwright', () => ( {
	chromium: { launch: vi.fn(), executablePath: vi.fn() },
} ) );

vi.mock( 'child_process', () => ( { execFile: vi.fn() } ) );

describe( 'browser-utils', () => {
	beforeEach( () => {
		vi.resetModules();
		vi.resetAllMocks();
		vi.mocked( chromium.executablePath ).mockReturnValue( process.execPath );
		vi.unstubAllEnvs();
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
	} );

	it( 'closes the shared browser once no page is open, and starts a new one when asked', async () => {
		vi.useFakeTimers();
		try {
			const idle = { contexts: vi.fn( () => [] ), close: vi.fn( async () => {} ) };
			const next = { contexts: vi.fn( () => [] ), close: vi.fn( async () => {} ) };
			vi.mocked( chromium.launch )
				.mockResolvedValueOnce( idle as never )
				.mockResolvedValueOnce( next as never );
			const { getSharedBrowser } = await import( '@studio/agent/node/browser-utils' );

			expect( await getSharedBrowser() ).toBe( idle );
			await vi.advanceTimersByTimeAsync( 3000 );

			expect( idle.close ).toHaveBeenCalled();
			expect( await getSharedBrowser() ).toBe( next );
		} finally {
			vi.useRealTimers();
		}
	} );

	it( 'keeps the shared browser while a page is open', async () => {
		vi.useFakeTimers();
		try {
			const busy = { contexts: vi.fn( () => [ {} ] ), close: vi.fn( async () => {} ) };
			vi.mocked( chromium.launch ).mockResolvedValueOnce( busy as never );
			const { getSharedBrowser } = await import( '@studio/agent/node/browser-utils' );

			await getSharedBrowser();
			await vi.advanceTimersByTimeAsync( 30_000 );

			expect( busy.close ).not.toHaveBeenCalled();
			expect( await getSharedBrowser() ).toBe( busy );
		} finally {
			vi.useRealTimers();
		}
	} );

	it( 'launches a headless browser on the headless shell before the full Chromium build', () => {
		const executablePath = process.execPath;

		const attempts = buildChromiumLaunchAttempts( {
			executablePath: () => executablePath,
		} );

		// With no executable or channel, Playwright picks its headless shell.
		expect( attempts ).toEqual( [ { timeout: 30_000 }, { executablePath, timeout: 30_000 } ] );
	} );

	it( 'launches a window on the full Chromium build first', () => {
		const executablePath = process.execPath;

		const attempts = buildChromiumLaunchAttempts(
			{ executablePath: () => executablePath },
			{ headless: false }
		);

		expect( attempts ).toEqual( [
			{
				headless: false,
				executablePath,
				timeout: 30_000,
			},
			{ headless: false, timeout: 30_000 },
		] );
	} );

	it( 'falls back to installed Chrome and Edge when the Chromium build is missing', () => {
		const attempts = buildChromiumLaunchAttempts( {
			executablePath: () => '/missing/chromium',
		} );

		expect( attempts ).toEqual( [
			{ timeout: 30_000 },
			{ channel: 'chrome', timeout: 30_000 },
			{ channel: 'msedge', timeout: 30_000 },
		] );
	} );

	it( 'tries to install Playwright Chromium when the managed browser is missing', async () => {
		const installBrowser = vi.fn().mockResolvedValue( undefined );
		let installed = false;

		const error = await ensurePlaywrightChromiumInstalled(
			{
				executablePath: () => ( installed ? process.execPath : '/missing/chromium' ),
			},
			async () => {
				installed = true;
				await installBrowser();
			}
		);

		expect( error ).toBeNull();
		expect( installBrowser ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'returns a helpful error when auto-install fails', async () => {
		const error = await ensurePlaywrightChromiumInstalled(
			{
				executablePath: () => '/missing/chromium',
			},
			async () => {
				throw new Error( 'network unavailable' );
			}
		);

		expect( error ).toContain( 'auto-install Playwright Chromium' );
		expect( error ).toContain( 'network unavailable' );
	} );

	it( 'uses installed Chrome without downloading Chromium', async () => {
		const browser = { close: vi.fn() };
		const { launchChromiumWithInstall } = await import( '@studio/agent/node/browser-utils' );
		vi.mocked( chromium.executablePath ).mockReturnValue( '/missing/chromium' );
		const launch = vi.mocked( chromium.launch ).mockImplementation( async ( options ) => {
			if ( options?.channel === 'chrome' ) {
				return browser as never;
			}
			throw new Error( 'browser missing' );
		} );

		await expect( launchChromiumWithInstall() ).resolves.toBe( browser );
		expect( launch ).toHaveBeenCalledWith(
			expect.objectContaining( { channel: 'chrome', timeout: 30_000 } )
		);
		expect( execFile ).not.toHaveBeenCalled();
	} );

	it( 'returns promptly during a single background install and launches after it finishes', async () => {
		const { launchChromiumWithInstall } = await import( '@studio/agent/node/browser-utils' );
		let finishInstall!: () => void;
		let installed = false;
		const browser = { close: vi.fn() };
		const launch = vi.mocked( chromium.launch ).mockImplementation( async () => {
			if ( installed ) {
				return browser as never;
			}
			throw new Error( 'browser missing' );
		} );
		vi.mocked( chromium.executablePath ).mockImplementation( () =>
			installed ? process.execPath : '/missing/chromium'
		);
		vi.mocked( execFile ).mockImplementation( ( _file, _args, _options, callback ) => {
			finishInstall = () => {
				installed = true;
				callback!( null, '', '' );
			};
			return {} as never;
		} );

		try {
			await expect( withTimeout( launchChromiumWithInstall(), 200, 'Test call' ) ).rejects.toThrow(
				'Studio is downloading the browser'
			);
			await Promise.all(
				[ 1, 2 ].map( () =>
					expect( withTimeout( launchChromiumWithInstall(), 200, 'Test call' ) ).rejects.toThrow(
						'Studio is downloading the browser'
					)
				)
			);
			await expect( withTimeout( launchChromiumWithInstall(), 200, 'Test call' ) ).rejects.toThrow(
				'Try again in a minute'
			);
			expect( execFile ).toHaveBeenCalledTimes( 1 );
			expect( execFile ).toHaveBeenCalledWith(
				process.execPath,
				[ expect.stringMatching( /cli\.js$/ ), 'install', 'chromium' ],
				expect.objectContaining( { timeout: 15 * 60_000 } ),
				expect.any( Function )
			);
			for ( const [ options ] of launch.mock.calls ) {
				expect( options ).toEqual( expect.objectContaining( { timeout: 30_000 } ) );
			}
		} finally {
			finishInstall();
			await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
		}
		await expect( launchChromiumWithInstall() ).resolves.toBe( browser );
		expect( execFile ).toHaveBeenCalledTimes( 1 );
	} );
} );
