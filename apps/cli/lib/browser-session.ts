import { execFile } from 'node:child_process';
import { ensurePlaywrightChromiumInstalled } from '@studio/agent/node';
import { installBrowserSessionCli } from 'cli/lib/import-runtime';

let installed: Promise< string > | undefined;

// The sessions run in Studio's Playwright, so Chromium is provisioned first.
async function install(): Promise< string > {
	const { chromium } = await import( 'playwright' );
	const browserProblem = await ensurePlaywrightChromiumInstalled( chromium );
	if ( browserProblem ) {
		throw new Error( browserProblem );
	}
	return installBrowserSessionCli();
}

/**
 * Runs one WP Codebox `browser-session` command and returns what it prints, also when a step of it
 * failed. The package downloads on first use.
 */
export async function runBrowserSession(
	args: string[],
	signal?: AbortSignal
): Promise< Record< string, unknown > > {
	installed ??= install().catch( ( error ) => {
		installed = undefined;
		throw error;
	} );
	const bin = await installed;
	return new Promise( ( resolve, reject ) => {
		execFile(
			process.execPath,
			[ bin, 'browser-session', ...args, '--json' ],
			{ maxBuffer: 64 * 1024 * 1024, signal, windowsHide: true },
			( error, stdout, stderr ) => {
				try {
					resolve( JSON.parse( stdout ) );
				} catch {
					reject( error ?? new Error( stderr.trim() || 'The browser session printed no result.' ) );
				}
			}
		);
	} );
}
