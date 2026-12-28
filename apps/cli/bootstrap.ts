import { mkdirSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { hideDirectoryOnWindows } from '@studio/common/lib/hide-dir-windows';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { reportCommandFailure, setupErrorReporting } from './lib/error-reporting';
import { getUnsupportedNodeVersionMessage } from './lib/node-version';

async function isNodeTooOld() {
	if ( ! getUnsupportedNodeVersionMessage( process.version, __MINIMUM_NODE_VERSION__ ) ) {
		return false;
	}
	try {
		const { loadTranslations } = await import( './lib/i18n' );
		await loadTranslations();
	} catch {
		// Older Node versions may not parse the translation chunks: say it in English.
	}
	console.error( getUnsupportedNodeVersionMessage( process.version, __MINIMUM_NODE_VERSION__ ) );
	return true;
}

async function bootstrap() {
	// Before anything else loads: the CLI's chunks use syntax older Node versions can't parse.
	if ( await isNodeTooOld() ) {
		process.exit( 1 );
		return;
	}

	if ( module.enableCompileCache && ! process.env.NODE_DISABLE_COMPILE_CACHE ) {
		try {
			const directory = getConfigDirectory();
			if ( mkdirSync( directory, { recursive: true, mode: 0o700 } ) !== undefined ) {
				await hideDirectoryOnWindows( directory );
			}
			module.enableCompileCache( path.join( directory, 'node-compile-cache' ) );
		} catch {
			// A cache that cannot be created should not prevent the CLI from running.
		}
	}

	// Load the CLI's chunks only after installing the cache.
	setupErrorReporting();
	const { main } = await import( './index' );
	await main();
}

let crashing = false;
async function onCrash( error: unknown ) {
	if ( crashing ) {
		return;
	}
	crashing = true;
	console.error( error );
	await reportCommandFailure( error, true );
	process.exit( 1 );
}

// Whoever reads the output can go away while a command runs (`studio site list | head -1`, an
// agent that stops listening). Without a listener the next write is an uncaught exception.
process.stdout.on( 'error', () => undefined );
process.stderr.on( 'error', () => undefined );

process.on( 'uncaughtException', onCrash );
void bootstrap().catch( onCrash );
