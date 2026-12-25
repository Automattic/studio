// Whether PHP run with `wp eval` changes a post's content by editing what that same post holds now,
// read in the same command. Such an edit can't restore a stale copy, so it needs no earlier read.
// This follows variables, not PHP semantics: whatever it can't follow is `other`.

const READS_ELSEWHERE =
	/\b(?:file_get_contents|file|fopen|readfile|base64_decode|gzinflate|gzuncompress|json_decode|unserialize|parse_str|eval)\b|\$\$/;

const variablesIn = ( text: string ): string[] => text.match( /\$\w+/g ) ?? [];

// Empties string literals, keeping the array keys that matter and the variables a double-quoted
// string interpolates, and drops comments.
function maskPhp( php: string ): string | undefined {
	let masked = '';
	for ( let i = 0; i < php.length; i++ ) {
		const char = php[ i ];
		if ( char === '#' || php.startsWith( '//', i ) ) {
			const end = php.indexOf( '\n', i );
			i = end === -1 ? php.length : end;
			masked += '\n';
		} else if ( php.startsWith( '/*', i ) ) {
			const end = php.indexOf( '*/', i + 2 );
			if ( end === -1 ) return undefined;
			i = end + 1;
		} else if ( php.startsWith( '<<<', i ) ) {
			return undefined;
		} else if ( char === '"' || char === "'" ) {
			let end = i + 1;
			while ( end < php.length && php[ end ] !== char ) {
				end += php[ end ] === '\\' ? 2 : 1;
			}
			if ( end >= php.length ) return undefined;
			const text = php.slice( i + 1, end );
			if ( text === 'post_content' || text === 'ID' ) {
				masked += `'${ text }'`;
			} else {
				const variables =
					char === '"' ? text.replace( /\\[\s\S]/g, '' ).match( /\$\w+(?:->\w+)?/g ) ?? [] : [];
				masked += `''${ variables.map( ( variable ) => ` . ${ variable }` ).join( '' ) }`;
			}
			i = end;
		} else {
			masked += char;
		}
	}
	return masked;
}

// The expression starting at `start`, up to the comma, bracket or semicolon that ends it.
function expressionAt( php: string, start: number ): string {
	let depth = 0;
	let end = start;
	for ( ; end < php.length; end++ ) {
		const char = php[ end ];
		if ( '([{'.includes( char ) ) depth++;
		else if ( ')]}'.includes( char ) && --depth < 0 ) break;
		else if ( depth === 0 && ( char === ',' || char === ';' ) ) break;
	}
	return php.slice( start, end ).trim();
}

// The start of the array literal around `at`.
function arrayStart( php: string, at: number ): number {
	let depth = 0;
	for ( let i = at - 1; i >= 0; i-- ) {
		if ( ')]}'.includes( php[ i ] ) ) depth++;
		else if ( '([{'.includes( php[ i ] ) && --depth < 0 ) return i + 1;
	}
	return 0;
}

// The value of `'ID' => …` in the array literal whose items start at `start`.
function idIn( php: string, start: number ): string | undefined {
	for ( let i = start; i < php.length;  ) {
		const item = expressionAt( php, i );
		const id = item.match( /^\s*'ID'\s*=>\s*([\s\S]+)$/ );
		if ( id ) return id[ 1 ];
		i = php.indexOf( item, i ) + item.length;
		if ( php[ i ] !== ',' ) return undefined;
		i++;
	}
	return undefined;
}

export function classifyContentEdit( php: string ): 'none' | 'in-place' | 'other' {
	const code = maskPhp( php );
	// A changed `->ID` saves one post's content over another.
	if ( code === undefined || READS_ELSEWHERE.test( code ) || /->\s*ID\s*=(?![=>])/.test( code ) ) {
		return 'other';
	}

	type Assignment = { at: number; name: string; appends: boolean; value: string; each?: boolean };
	const assignments: Assignment[] = [ ...code.matchAll( /(\$\w+)\s*(\.?)=(?![=>])/g ) ].map(
		( match ) => ( {
			at: match.index,
			name: match[ 1 ],
			appends: match[ 2 ] === '.',
			value: expressionAt( code, match.index + match[ 0 ].length ),
		} )
	);
	for ( const match of code.matchAll(
		/\bforeach\s*\(([\s\S]+?)\bas\s+(?:(\$\w+)\s*=>\s*)?&?\s*(\$\w+)/g
	) ) {
		for ( const name of [ match[ 2 ], match[ 3 ] ] ) {
			if ( name )
				assignments.push( {
					at: match.index,
					name,
					appends: false,
					value: match[ 1 ],
					each: true,
				} );
		}
	}
	const lastAssignment = ( name: string, before: number ) =>
		assignments
			.filter( ( item ) => item.name === name && ! item.appends && item.at < before )
			.sort( ( a, b ) => b.at - a.at )[ 0 ];

	// Names the post an ID or post expression stands for: its number, or the assignment it comes from.
	const postOf = ( expression: string, before: number ): string => {
		const value = expression.replace( /^\(\s*int\s*\)\s*/, '' ).trim();
		const call = value.match( /^(?:get_post|intval)\s*\(/ );
		if ( call ) return postOf( expressionAt( value, call[ 0 ].length ), before );
		const variable = value.match( /^(\$\w+)(?:\s*->\s*ID)?$/ )?.[ 1 ];
		if ( ! variable ) return value;
		const from = lastAssignment( variable, before );
		if ( ! from ) return variable;
		return ! from.each &&
			/^(?:\d+|\$\w+(?:\s*->\s*ID)?|\(\s*int\s*\).+|(?:get_post|intval)\s*\(.+\))$/.test(
				from.value
			)
			? postOf( from.value, from.at )
			: `${ variable }@${ from.at }`;
	};

	// The posts whose current content an expression is made from.
	const sourcesOf = ( value: string, before: number, seen: string[] = [] ): Set< string > => {
		const sources = new Set< string >();
		for ( const match of value.matchAll( /\bget_post_field\s*\(\s*'post_content'\s*,/g ) ) {
			sources.add( postOf( expressionAt( value, match.index + match[ 0 ].length ), before ) );
		}
		for ( const match of value.matchAll(
			/(\$\w+|\bget_post\s*\([^()]*(?:\([^()]*\)[^()]*)*\))\s*->\s*post_content\b/g
		) ) {
			sources.add( postOf( match[ 1 ], before ) );
		}
		for ( const name of new Set( variablesIn( value.replace( /\$\w+\s*->/g, '' ) ) ) ) {
			if ( seen.includes( name ) ) continue;
			const own = assignments.filter( ( item ) => item.name === name );
			// `$c = str_replace( …, $c )` keeps `$c` what it was. A value set from anything
			// else, even in another branch, may be a whole new page.
			const made = own.filter(
				( item ) => ! item.appends && ! variablesIn( item.value ).includes( name )
			);
			if (
				! made.length ||
				made.some( ( item ) => ! sourcesOf( item.value, item.at, [ ...seen, name ] ).size )
			) {
				continue;
			}
			const start = made
				.filter( ( item ) => item.at < before )
				.sort( ( a, b ) => b.at - a.at )[ 0 ];
			for ( const item of own ) {
				if ( start && item.at >= start.at && item.at < before ) {
					sourcesOf( item.value, item.at, [ ...seen, name ] ).forEach( ( post ) =>
						sources.add( post )
					);
				}
			}
		}
		return sources;
	};

	const writes: { at: number; post?: string; value: string }[] = [];
	let unexplained = code.replace( /\bget_post_field\s*\(\s*'post_content'/g, '' );
	unexplained = unexplained.replace( /'post_content'\s*(?:=>|\]\s*=(?![=>]))/g, '' );
	if ( unexplained.includes( "'post_content'" ) ) {
		return 'other';
	}
	for ( const match of code.matchAll( /'post_content'\s*=>/g ) ) {
		writes.push( {
			at: match.index,
			post: idIn( code, arrayStart( code, match.index ) ),
			value: expressionAt( code, match.index + match[ 0 ].length ),
		} );
	}
	for ( const match of code.matchAll( /(\$\w+)\s*\[\s*'post_content'\s*\]\s*=(?![=>])/g ) ) {
		const literal = lastAssignment( match[ 1 ], match.index )?.value ?? '';
		const items = literal.match( /^(?:array\s*\(|\[)/ )?.[ 0 ].length;
		writes.push( {
			at: match.index,
			post: items === undefined ? undefined : idIn( literal, items ),
			value: expressionAt( code, match.index + match[ 0 ].length ),
		} );
	}
	for ( const match of code.matchAll( /(\$\w+)\s*->\s*post_content\s*(\.?)=(?![=>])/g ) ) {
		writes.push( {
			at: match.index,
			post: match[ 1 ],
			value:
				( match[ 2 ] ? `${ match[ 1 ] }->post_content . ` : '' ) +
				expressionAt( code, match.index + match[ 0 ].length ),
		} );
	}
	if ( ! writes.length ) {
		return 'none';
	}
	return writes.every( ( { at, post, value } ) => {
		const sources = sourcesOf( value, at );
		return post !== undefined && sources.size === 1 && sources.has( postOf( post, at ) );
	} )
		? 'in-place'
		: 'other';
}
