import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SupportedTerminal } from '@studio/common/lib/user-settings/terminal';

const MACOS_TERMINAL_BUNDLE_IDS: Record< SupportedTerminal, string > = {
	terminal: 'com.apple.Terminal',
	iterm: 'com.googlecode.iterm2',
	warp: 'dev.warp.Warp-Stable',
	ghostty: 'com.mitchellh.ghostty',
	cmux: 'com.cmuxterm.app',
	herdr: 'dev.herdr.app',
	rex: 'com.superlogical.rex',
};

const HERDR_READY_TIMEOUT_MS = 10_000;
const HERDR_RETRY_DELAY_MS = 250;

// Paths travel as arguments rather than through a shell, so a folder name can't run anything.
function run( file: string, args: string[] ): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		execFile( file, args, ( error, stdout ) => ( error ? reject( error ) : resolve( stdout ) ) );
	} );
}

function findHerdrExecutable(): string | null {
	const executable = path.join( 'Herdr.app', 'Contents', 'MacOS', 'Herdr' );
	const candidates = [
		path.join( '/Applications', executable ),
		path.join( os.homedir(), 'Applications', executable ),
	];
	return candidates.find( ( candidate ) => fs.existsSync( candidate ) ) ?? null;
}

// Herdr reports a failed command as `{ "error": … }` on stdout with a zero exit code.
async function openHerdrSpace( herdr: string, cwd: string ): Promise< string | null > {
	try {
		const result = JSON.parse( await run( herdr, [ 'do', 'space.new', '--folder', cwd ] ) );
		return typeof result?.error === 'string' ? result.error : null;
	} catch ( error ) {
		return error instanceof Error ? error.message : String( error );
	}
}

/**
 * Herdr ignores a folder passed to `open`, so the folder goes to its own command line as a new
 * space. A Herdr that has only just started refuses commands for a moment, hence the retries.
 */
async function openHerdr( cwd: string ): Promise< void > {
	await run( 'open', [ '-b', MACOS_TERMINAL_BUNDLE_IDS.herdr ] );

	const herdr = findHerdrExecutable();
	if ( ! herdr ) {
		return;
	}

	const deadline = Date.now() + HERDR_READY_TIMEOUT_MS;
	for (;;) {
		const failure = await openHerdrSpace( herdr, cwd );
		if ( failure === null ) {
			return;
		}
		if ( Date.now() >= deadline ) {
			throw new Error( `Herdr could not open ${ cwd }: ${ failure }` );
		}
		await new Promise( ( resolve ) => setTimeout( resolve, HERDR_RETRY_DELAY_MS ) );
	}
}

/** Opens `cwd` in a terminal on macOS. */
export async function openMacosTerminal(
	preferredTerminal: SupportedTerminal,
	cwd: string
): Promise< void > {
	if ( preferredTerminal === 'herdr' ) {
		return openHerdr( cwd );
	}
	await run( 'open', [ '-b', MACOS_TERMINAL_BUNDLE_IDS[ preferredTerminal ], cwd ] );
}
