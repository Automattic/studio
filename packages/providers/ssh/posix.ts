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

/** `a.{b,c{d,e}}` as `a.b`, `a.cd`, `a.ce`: a pattern's `{a,b}` alternatives, each written out. */
export function expandBraces( pattern: string ): string[] {
	let depth = 0;
	let open = 0;
	let commas: number[] = [];
	for ( let index = 0; index < pattern.length; index++ ) {
		const char = pattern[ index ];
		if ( char === '{' && depth++ === 0 ) {
			open = index;
			commas = [];
		} else if ( char === ',' && depth === 1 ) {
			commas.push( index );
		} else if ( char === '}' && depth > 0 && --depth === 0 && commas.length ) {
			const bounds = [ open, ...commas, index ];
			return bounds
				.slice( 1 )
				.flatMap( ( end, choice ) =>
					expandBraces(
						pattern.slice( 0, open ) +
							pattern.slice( bounds[ choice ] + 1, end ) +
							pattern.slice( index + 1 )
					)
				);
		}
	}
	return [ pattern ];
}

// A segment no wildcard matches unless the pattern names its dot: a dot file or folder.
const VISIBLE = '(?=[^/.])';

function segmentSource( segment: string ): string {
	let source = segment.startsWith( '.' ) ? '' : VISIBLE;
	for ( let index = 0; index < segment.length; index++ ) {
		const char = segment[ index ];
		const close = char === '[' ? segment.indexOf( ']', index + 2 ) : -1;
		if ( char === '*' ) {
			source += '[^/]*';
		} else if ( char === '?' ) {
			source += '[^/]';
		} else if ( close > 0 ) {
			const set = segment.slice( index + 1, close ).replace( /^!/, '^' );
			source += `(?!/)[${ set.replace( /[\\[\]]/g, '\\$&' ) }]`;
			index = close;
		} else {
			source += char.replace( /[\\^$.*+?()[\]{}|/]/g, '\\$&' );
		}
	}
	return source;
}

/**
 * A test for the files a glob matches, each a path with `/` separators: `*`, `?`, `[…]`, `{a,b}`,
 * and `**` for any folders. Letter case counts, as it does on a server.
 */
export function globMatcher( pattern: string ): ( file: string ) => boolean {
	const sources = expandBraces( pattern.replace( /\\/g, '/' ) ).map( ( alternative ) => {
		const parts = alternative.split( '/' );
		return parts
			.map( ( part, index ) => {
				const last = index === parts.length - 1;
				if ( part === '**' ) {
					return last ? `${ VISIBLE }[^/]+(?:/${ VISIBLE }[^/]+)*` : `(?:${ VISIBLE }[^/]+/)*`;
				}
				return segmentSource( part ) + ( last ? '' : '/' );
			} )
			.join( '' );
	} );
	const regex = new RegExp( `^(?:${ sources.join( '|' ) })$` );
	return ( file ) => regex.test( file );
}
