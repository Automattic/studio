// Studio versions: turns what the user names (`local`, `trunk`, `v2.7.0`,
// `#6812`, a commit) into a commit. Modal builds that commit into an image
// (modal/image.mjs).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { REPO_ROOT } from './config.mjs';

const git = ( args, cwd = REPO_ROOT ) =>
	execFileSync( 'git', args, {
		cwd,
		encoding: 'utf8',
		stdio: [ 'ignore', 'pipe', 'pipe' ],
	} ).trim();

export const evalRunnerOf = ( dir ) => path.join( dir, 'apps/cli/dist/cli/eval-runner.mjs' );
export const studioCliOf = ( dir ) => path.join( dir, 'apps/cli/dist/cli/main.mjs' );

// The git ref to fetch for what the user typed: `#6812` and `pr/6812` are
// pull requests, anything else is a branch, tag or commit as it is.
function refToFetch( ref ) {
	const pr = /^(?:#|pr\/|pull\/)(\d+)$/i.exec( ref );
	return pr ? `refs/pull/${ pr[ 1 ] }/head` : ref;
}

function isSha( ref ) {
	return /^[0-9a-f]{40}$/.test( ref );
}

// { ref, sha, dirty? } for one Studio version.
export function resolveStudio( ref, { repo = REPO_ROOT, remote = 'origin' } = {} ) {
	if ( ! ref || ref === 'local' ) {
		const sha = git( [ 'rev-parse', 'HEAD' ], repo );
		const dirty = git( [ 'status', '--porcelain', '--', 'apps', 'packages' ], repo ) !== '';
		return { ref: 'local', sha, dirty, pushed: isOnRemote( sha, { repo, remote } ) };
	}
	if ( isSha( ref ) ) return { ref: ref.slice( 0, 8 ), sha: ref };
	try {
		git( [ 'fetch', '--quiet', remote, refToFetch( ref ) ], repo );
		return { ref, sha: git( [ 'rev-parse', 'FETCH_HEAD' ], repo ) };
	} catch {
		// Offline, or a short commit id: what the clone already knows.
		try {
			return { ref, sha: git( [ 'rev-parse', '--verify', `${ ref }^{commit}` ], repo ) };
		} catch {
			throw new Error( `Can't find the Studio version "${ ref }" (a branch, tag, #PR or commit).` );
		}
	}
}

// Whether GitHub has the commit, so Modal can build it. GitHub serves any
// commit it has by its id, and refuses one it doesn't.
function isOnRemote( sha, { repo = REPO_ROOT, remote = 'origin' } = {} ) {
	try {
		git( [ 'fetch', '--quiet', remote, sha ], repo );
		return true;
	} catch {
		return false;
	}
}

// Release tags, newest first: v2.7.0, v2.6.3, …
export function listReleases( { repo = REPO_ROOT, remote = 'origin', limit = 5 } = {} ) {
	let out = '';
	try {
		out = git( [ 'ls-remote', '--tags', '--refs', remote, 'v*' ], repo );
	} catch {
		out = git( [ 'tag', '--list', 'v*' ], repo );
	}
	const tags = out
		.split( '\n' )
		.map( ( line ) => line.trim().split( /\s+/ ).at( -1 )?.replace( 'refs/tags/', '' ) )
		.filter( ( tag ) => /^v\d+\.\d+\.\d+$/.test( tag ?? '' ) );
	const parts = ( tag ) => tag.slice( 1 ).split( '.' ).map( Number );
	tags.sort( ( a, b ) => {
		const [ x, y ] = [ parts( a ), parts( b ) ];
		return y[ 0 ] - x[ 0 ] || y[ 1 ] - x[ 1 ] || y[ 2 ] - x[ 2 ];
	} );
	return tags.slice( 0, limit );
}
