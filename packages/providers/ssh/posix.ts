import { braceExpand, Minimatch } from 'minimatch';

// A server's paths and the globs that match them, which are POSIX whatever this computer is.

// The path's segments, with `.` and `..` resolved. A `..` that leaves a relative path stays.
function segments( path: string ): string[] {
	const absolute = path.startsWith( '/' );
	const kept: string[] = [];
	for ( const segment of path.split( '/' ) ) {
		if ( segment === '..' ) {
			if ( kept.length && kept.at( -1 ) !== '..' ) {
				kept.pop();
			} else if ( ! absolute ) {
				kept.push( '..' );
			}
		} else if ( segment && segment !== '.' ) {
			kept.push( segment );
		}
	}
	return kept;
}

export function normalize( path: string ): string {
	const root = path.startsWith( '/' ) ? '/' : '';
	const trailing = path.endsWith( '/' ) ? '/' : '';
	const body = segments( path ).join( '/' );
	return body ? root + body + trailing : root || `.${ trailing }`;
}

// The paths as one absolute path, from the last absolute one on. A server has no working directory
// to start from: a relative path starts at `/`.
export function resolve( ...paths: string[] ): string {
	let joined = '';
	for ( let index = paths.length - 1; index >= 0 && ! joined.startsWith( '/' ); index-- ) {
		joined = `${ paths[ index ] }/${ joined }`;
	}
	return `/${ segments( `/${ joined }` ).join( '/' ) }`;
}

export function relative( from: string, to: string ): string {
	const source = segments( resolve( from ) );
	const target = segments( resolve( to ) );
	let shared = 0;
	while ( shared < source.length && source[ shared ] === target[ shared ] ) {
		shared++;
	}
	return [ ...source.slice( shared ).map( () => '..' ), ...target.slice( shared ) ].join( '/' );
}

// Node's own `path.matchesGlob` is minimatch with these options, but for letter case, which counts
// here as it does on a server, whatever this computer is.
const GLOB = {
	windowsPathsNoEscape: true,
	nonegate: true,
	nocomment: true,
	optimizationLevel: 2,
	platform: 'linux',
} as const;

/** `a.{b,c{d,e}}` as `a.b`, `a.cd`, `a.ce`: a pattern's `{a,b}` alternatives, each written out. */
export function expandBraces( pattern: string ): string[] {
	return braceExpand( pattern );
}

/** A test for the files a glob matches, each a path with `/` separators. */
export function globMatcher( pattern: string ): ( file: string ) => boolean {
	const glob = new Minimatch( pattern, GLOB );
	return ( file ) => glob.match( file );
}
