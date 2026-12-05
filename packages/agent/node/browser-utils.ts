/**
 * Shared browser management for AI tools.
 *
 * Provides a lazily-launched Playwright Chromium singleton used by both the
 * screenshot tool and the block validator.  A future Electron BrowserWindow
 * backend could be added behind the same interface.
 */

import { execFile } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';

type Browser = Awaited< ReturnType< ( typeof import('playwright') )[ 'chromium' ][ 'launch' ] > >;
type Chromium = Awaited< typeof import('playwright') >[ 'chromium' ];
type ChromiumLaunchOptions = Parameters< Chromium[ 'launch' ] >[ 0 ];
type InstallBrowserFn = () => Promise< void >;

const BROWSER_LAUNCH_TIMEOUT_MS = 30_000;
const BROWSER_INSTALL_TIMEOUT_MS = 15 * 60_000;

let install: { promise: Promise< void >; startedAt: number } | null = null;
let lastInstallError: string | null = null;

function downloadingError(): Error {
	const seconds = Math.floor( ( Date.now() - ( install?.startedAt ?? Date.now() ) ) / 1000 );
	return new Error(
		`Studio is downloading the browser that block validation and screenshots need (started ${ seconds }s ago). Try again in a minute.`
	);
}

let browserPromise: Promise< Browser > | null = null;
// The shared browser is a whole Chromium, a few hundred MB, and the process that holds it can live as
// long as an agent conversation. The calls of one turn come back to back, so it closes once it has had
// no page open for this long, and the next call starts it again.
const BROWSER_IDLE_CLOSE_MS = 3000;
let idleTimer: ReturnType< typeof setTimeout > | undefined;
let exitCleanupRegistered = false;

function closeWhenIdle( browser: Browser ) {
	clearTimeout( idleTimer );
	idleTimer = setTimeout( () => {
		if ( browser.contexts().length > 0 ) {
			closeWhenIdle( browser );
			return;
		}
		void browserPromise?.then( ( current ) => {
			if ( current === browser ) {
				browserPromise = null;
				void browser.close().catch( () => {} );
			}
		} );
	}, BROWSER_IDLE_CLOSE_MS );
	idleTimer.unref();
}
const execFileAsync = promisify( execFile );

export function buildChromiumLaunchAttempts(
	chromium: Pick< Chromium, 'executablePath' >,
	overrides: ChromiumLaunchOptions = {}
): ChromiumLaunchOptions[] {
	const executablePath = chromium.executablePath();
	const base: ChromiumLaunchOptions = {
		...overrides,
		timeout: BROWSER_LAUNCH_TIMEOUT_MS,
	};
	// `executablePath()` names the full Chromium build, which a window needs. Left to
	// itself, Playwright runs a headless launch on its headless shell: the same engine
	// in fewer processes, holding far less memory.
	const playwrightDefault: ChromiumLaunchOptions = { ...base };
	const fullBrowsers: ChromiumLaunchOptions[] =
		executablePath && existsSync( executablePath )
			? [ { ...base, executablePath } ]
			: [
					{ ...base, channel: 'chrome' },
					{ ...base, channel: 'msedge' },
			  ];

	return base.headless === false
		? [ ...fullBrowsers, playwrightDefault ]
		: [ playwrightDefault, ...fullBrowsers ];
}

async function installPlaywrightChromium(): Promise< void > {
	const packageJsonPath = fileURLToPath( import.meta.resolve( 'playwright/package.json' ) );
	const cliPath = path.join( path.dirname( packageJsonPath ), 'cli.js' );

	await execFileAsync( process.execPath, [ cliPath, 'install', 'chromium' ], {
		env: {
			...process.env,
			CI: process.env.CI ?? '1',
		},
		maxBuffer: 10 * 1024 * 1024,
		timeout: BROWSER_INSTALL_TIMEOUT_MS,
	} );
}

export async function ensurePlaywrightChromiumInstalled(
	chromium: Pick< Chromium, 'executablePath' >,
	installBrowser: InstallBrowserFn = installPlaywrightChromium
): Promise< string | null > {
	const executablePath = chromium.executablePath();
	if ( existsSync( executablePath ) ) {
		return null;
	}

	try {
		await installBrowser();
	} catch ( error ) {
		return (
			'Studio MCP could not auto-install Playwright Chromium. ' +
			`${ error instanceof Error ? error.message : String( error ) }`
		);
	}

	if ( ! existsSync( chromium.executablePath() ) ) {
		return 'Studio MCP attempted to install Playwright Chromium, but the browser executable is still unavailable.';
	}

	return null;
}

/**
 * Launch a Chromium browser, starting a background install of managed Chromium
 * if it is missing. Accepts launch `overrides` (e.g. `headless: false` and custom
 * `args`) so callers that need their own window configuration still get the
 * executable-path fallback and on-demand install behaviour. Throws a
 * diagnostic error if no browser can be launched.
 */
export async function launchChromiumWithInstall(
	overrides: ChromiumLaunchOptions = {},
	toolContext = 'Studio MCP screenshot/validation tools'
): Promise< Browser > {
	if ( install ) {
		throw downloadingError();
	}
	const { chromium } = await import( 'playwright' );
	const launchErrors: string[] = [];
	const browser = await tryLaunchChromium( chromium, launchErrors, overrides );
	if ( browser ) {
		return browser;
	}

	if ( ! existsSync( chromium.executablePath() ) ) {
		const previousFailure = lastInstallError;
		if ( ! install ) {
			lastInstallError = null;
			install = {
				startedAt: Date.now(),
				promise: ensurePlaywrightChromiumInstalled( chromium )
					.then( ( error ) => {
						lastInstallError = error;
					} )
					.finally( () => {
						install = null;
					} ),
			};
		}
		throw previousFailure ? new Error( previousFailure ) : downloadingError();
	}

	throw new Error(
		`Unable to launch a browser for ${ toolContext }. ` +
			`Tried ${ launchErrors.map( ( error ) => error.split( ': ', 1 )[ 0 ] ).join( ', ' ) }. ` +
			'If Playwright Chromium is missing, run `studio mcp` again with network access so Studio can install it automatically. ' +
			`Launch errors: ${ launchErrors.join( ' | ' ) }`
	);
}

/**
 * Returns (and lazily launches) a shared Chromium browser instance.
 * The browser is cleaned up automatically on process exit.
 */
export async function getSharedBrowser(): Promise< Browser > {
	if ( ! browserPromise ) {
		browserPromise = launchChromiumWithInstall().catch( ( error ) => {
			browserPromise = null;
			throw error;
		} );
		if ( ! exitCleanupRegistered ) {
			exitCleanupRegistered = true;
			const cleanup = () => {
				void browserPromise?.then( ( browser ) => browser.close() ).catch( () => {} );
				browserPromise = null;
			};
			process.on( 'exit', cleanup );
			process.on( 'SIGINT', cleanup );
			process.on( 'SIGTERM', cleanup );
		}
	}
	const browser = await browserPromise;
	closeWhenIdle( browser );
	return browser;
}

/**
 * Close the shared browser instance (if any) so the Node.js event loop can
 * drain and the process can exit naturally without calling process.exit().
 */
export async function closeSharedBrowser(): Promise< void > {
	clearTimeout( idleTimer );
	if ( browserPromise ) {
		const browser = await browserPromise;
		await browser.close().catch( () => {} );
		browserPromise = null;
	}
}

async function tryLaunchChromium(
	chromium: Pick< Chromium, 'launch' | 'executablePath' >,
	launchErrors: string[],
	overrides: ChromiumLaunchOptions = {}
): Promise< Browser | undefined > {
	for ( const attempt of buildChromiumLaunchAttempts( chromium, overrides ) ) {
		if ( ! attempt ) {
			continue;
		}
		const attemptedTarget = attempt.executablePath
			? `executablePath=${ attempt.executablePath }`
			: attempt.channel
			? `channel=${ attempt.channel }`
			: 'playwright-default';

		try {
			return await chromium.launch( attempt );
		} catch ( error ) {
			launchErrors.push(
				`${ attemptedTarget }: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	}
}
