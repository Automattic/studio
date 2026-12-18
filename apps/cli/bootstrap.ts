import { mkdirSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import semver from 'semver';
import { hideDirectoryOnWindows } from '@studio/common/lib/hide-dir-windows';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { reportCommandFailure, setupErrorReporting } from './lib/error-reporting';

async function bootstrap() {
	// The CLI's chunks can use syntax an older Node.js can't parse, so check before loading them.
	// Translations load with those chunks, so this message stays in English.
	if ( semver.lt( process.version, __MINIMUM_NODE_VERSION__ ) ) {
		console.error(
			`WordPress Studio CLI requires Node.js ${ __MINIMUM_NODE_VERSION__ } or newer. You are running ${ process.version }.\nUpgrade Node.js and run this command again.\nDownload: https://nodejs.org/en/download`
		);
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

process.on( 'uncaughtException', onCrash );
void bootstrap().catch( onCrash );
