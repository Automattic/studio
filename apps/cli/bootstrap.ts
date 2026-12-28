import { mkdirSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { hideDirectoryOnWindows } from '@studio/common/lib/hide-dir-windows';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { reportCommandFailure, setupErrorReporting } from './lib/error-reporting';
import { getUnsupportedNodeMessage } from './lib/node-version';

async function bootstrap() {
	// An older Node.js cannot parse the CLI's code, so check before loading it.
	const unsupportedNodeMessage = getUnsupportedNodeMessage(
		process.version,
		__MINIMUM_NODE_VERSION__
	);
	if ( unsupportedNodeMessage ) {
		console.error( unsupportedNodeMessage );
		return process.exit( 1 );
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

process.on( 'uncaughtException', onCrash );
void bootstrap().catch( onCrash );
