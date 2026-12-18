// Loaded into Studio's eval runner with NODE_OPTIONS=--import. Newer runners
// (Studio PR 5146 and after) unregister the run's sites and then remove their
// `studio-eval-sites-*` folder before they exit, so the bench cannot copy the
// sites afterwards. This copies them to $BENCH_KEEP_SITES just before that
// folder is removed. The runner unregisters the sites first, so their config
// entries are read while the run goes on and kept in memory.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { keepSites } from './sites.mjs';

const dest = process.env.BENCH_KEEP_SITES;
const ROOT_NAME = /^studio-eval-sites-/;
// Only the runner itself, not the CLIs and tools it starts with the same NODE_OPTIONS.
const isRunner = /eval-runner(-entry)?\.m?js$/.test( process.argv[ 1 ] ?? '' );

export function isSitesRoot( target ) {
	return ROOT_NAME.test( path.basename( String( target ) ) );
}

// Site entries by path, from every eval config this run can see.
const seen = new Map();
function configFiles() {
	const files = [];
	if ( process.env.DEV_CONFIG_DIR )
		files.push( path.join( process.env.DEV_CONFIG_DIR, 'config.json' ) );
	try {
		for ( const name of fs.readdirSync( os.tmpdir() ) ) {
			if ( name.startsWith( 'studio-eval-config-' ) )
				files.push( path.join( os.tmpdir(), name, 'config.json' ) );
		}
	} catch {
		// Best effort: go on without it.
	}
	return files;
}
export function recordSites() {
	for ( const file of configFiles() ) {
		try {
			for ( const site of JSON.parse( fs.readFileSync( file, 'utf8' ) ).sites ?? [] ) {
				if ( site?.path && /studio-eval-sites-/.test( site.path ) ) {
					// No provider entries: the eval config's providers hold login tokens.
					seen.set( site.path, site );
				}
			}
		} catch {
			// Best effort: go on without it.
		}
	}
}

let kept = false;
export function keepBeforeRemove( target, to = dest ) {
	if ( kept || ! to || ! isSitesRoot( target ) || ! fs.existsSync( target ) ) return;
	kept = true;
	try {
		recordSites();
		const real = fs.realpathSync( target );
		const known = [ ...seen.values() ].filter( ( site ) => {
			try {
				return fs.realpathSync( site.path ).startsWith( real + path.sep );
			} catch {
				return (
					path.resolve( site.path ).startsWith( real + path.sep ) ||
					site.path.startsWith( String( target ) + path.sep )
				);
			}
		} );
		keepSites( target, to, known.length ? known : null );
	} catch ( error ) {
		console.warn( '[bench] could not keep sites:', error );
	}
}

if ( dest && isRunner ) {
	const timer = setInterval( recordSites, 2000 );
	timer.unref();
	const promises = fs.promises;
	const rm = promises.rm;
	promises.rm = async function ( target, ...rest ) {
		keepBeforeRemove( target );
		return rm.call( this, target, ...rest );
	};
	const rmSync = fs.rmSync;
	fs.rmSync = function ( target, ...rest ) {
		keepBeforeRemove( target );
		return rmSync.call( this, target, ...rest );
	};
	syncBuiltinESMExports();
}
