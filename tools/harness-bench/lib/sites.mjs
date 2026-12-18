// Keeps the sites a run made. Studio's eval runner makes each case's sites in
// a fresh `studio-eval-sites-*` folder under the temp dir and its config in a
// `studio-eval-config-*` folder. It trashes only its two bystander sites; the
// run's own sites stay in the temp dir, where macOS clears old files after a
// few days. So right after a run we copy them into the run's results folder.
import { execFileSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SITES_PREFIX = 'studio-eval-sites-';
const CONFIG_PREFIX = 'studio-eval-config-';

const tmp = () => realpathSync( process.env.BENCH_EVAL_TMP || os.tmpdir() );

export function listSiteRoots() {
	return readdirSync( tmp() )
		.filter( ( name ) => name.startsWith( SITES_PREFIX ) )
		.map( ( name ) => path.join( tmp(), name ) );
}

// The eval config that lists sites under `root`, without its providers
// (they hold the user's login tokens).
function findEvalConfig( root ) {
	const real = realpathSync( root );
	for ( const name of readdirSync( tmp() ) ) {
		if ( ! name.startsWith( CONFIG_PREFIX ) ) continue;
		const file = path.join( tmp(), name, 'config.json' );
		if ( ! existsSync( file ) ) continue;
		try {
			const config = JSON.parse( readFileSync( file, 'utf8' ) );
			const sites = ( config.sites ?? [] ).filter( ( site ) =>
				realPath( site.path ).startsWith( real + path.sep )
			);
			if ( sites.length ) return { version: config.version, install: config.install, sites };
		} catch {
			// Best effort: go on without it.
		}
	}
	return null;
}

function realPath( p ) {
	try {
		return realpathSync( p );
	} catch {
		return p;
	}
}

// Copies each site under `root` (not the runner's bystander sites) to
// `dest/<name>`, and the eval config's site entries to `dest/eval-config.json`
// with paths pointing at the copies. Returns the kept site names. `known` is
// the site entries seen earlier, for a runner that unregisters its sites
// before it removes them (lib/keep-sites-preload.mjs).
export function keepSites( root, to, known = null ) {
	const dest = path.resolve( to );
	const names = readdirSync( root ).filter( ( name ) => ! name.startsWith( 'eval-bystander-' ) );
	if ( ! names.length ) return [];
	mkdirSync( dest, { recursive: true } );
	for ( const name of names ) {
		// -c clones on APFS, so a copy costs no disk until a file changes. GNU cp has no -c.
		const flags = process.platform === 'darwin' ? '-cR' : '-a';
		execFileSync( 'cp', [ flags, path.join( root, name ), path.join( dest, name ) ] );
	}
	const config = known ? { sites: known } : findEvalConfig( root );
	const real = realpathSync( root );
	const sites = ( config?.sites ?? [] )
		.filter( ( site ) =>
			names.includes( path.relative( real, realPath( site.path ) ).split( path.sep )[ 0 ] )
		)
		.map( ( site ) => ( {
			...site,
			originalPath: site.path,
			path: path.join( dest, path.relative( real, realPath( site.path ) ) ),
		} ) );
	writeFileSync(
		path.join( dest, 'eval-config.json' ),
		JSON.stringify(
			{ version: config?.version ?? 2, install: config?.install, root: real, sites },
			null,
			2
		)
	);
	return names;
}
