const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

// The spellings of a path pi looks a file up by, in its order: as written, then the ones macOS gives
// names a model types otherwise, then both with plain spaces.
export function spellingsOf( file: string ): string[] {
	const variants = ( name: string ) => {
		const decomposed = name.normalize( 'NFD' );
		return [
			name,
			name.replace( / (AM|PM)\./gi, '\u202F$1.' ),
			decomposed,
			name.replace( /'/g, '\u2019' ),
			decomposed.replace( /'/g, '\u2019' ),
		];
	};
	return [
		...new Set( [ ...variants( file ), ...variants( file.replace( UNICODE_SPACES, ' ' ) ) ] ),
	];
}
