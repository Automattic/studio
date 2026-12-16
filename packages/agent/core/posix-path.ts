import type { PlatformPath } from './platform';

// POSIX paths, as on a site's server, for code that runs where Node's `path` is not.

function normalize( path: string ): string {
	const absolute = path.startsWith( '/' );
	const parts: string[] = [];
	for ( const part of path.split( '/' ) ) {
		if ( part === '..' && parts.length && parts[ parts.length - 1 ] !== '..' ) {
			parts.pop();
		} else if ( part === '..' ? ! absolute : part && part !== '.' ) {
			parts.push( part );
		}
	}
	return ( absolute ? '/' : '' ) + parts.join( '/' ) || ( absolute ? '/' : '.' );
}

export function join( ...paths: string[] ): string {
	return normalize( paths.filter( Boolean ).join( '/' ) );
}

// Relative paths resolve from the root: a server has no working directory here.
export function resolve( ...paths: string[] ): string {
	let resolved = '';
	for ( const path of [ ...paths ].reverse() ) {
		resolved = resolved ? `${ path }/${ resolved }` : path;
		if ( path.startsWith( '/' ) ) {
			break;
		}
	}
	return normalize( `/${ resolved }` );
}

function relative( from: string, to: string ): string {
	const source = resolve( from ).split( '/' ).filter( Boolean );
	const target = resolve( to ).split( '/' ).filter( Boolean );
	let shared = 0;
	while ( shared < source.length && source[ shared ] === target[ shared ] ) {
		shared++;
	}
	return [ ...source.slice( shared ).map( () => '..' ), ...target.slice( shared ) ].join( '/' );
}

function trimEnd( path: string ): string {
	let end = path.length;
	while ( end > 0 && path[ end - 1 ] === '/' ) {
		end--;
	}
	return path.slice( 0, end );
}

function basename( path: string ): string {
	return trimEnd( path ).split( '/' ).pop() ?? '';
}

function dirname( path: string ): string {
	const trimmed = trimEnd( path );
	const end = trimmed.lastIndexOf( '/' );
	if ( end === -1 ) {
		return path.startsWith( '/' ) ? '/' : '.';
	}
	return trimmed.slice( 0, end ) || '/';
}

function extname( path: string ): string {
	const name = basename( path );
	const dot = name.lastIndexOf( '.' );
	return dot > 0 ? name.slice( dot ) : '';
}

export const posixPath: PlatformPath = {
	join,
	resolve,
	relative,
	dirname,
	basename,
	extname,
	isAbsolute: ( path ) => path.startsWith( '/' ),
	sep: '/',
};
