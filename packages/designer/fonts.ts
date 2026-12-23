import type { BrandTokens, FontManifest } from './tokens';

const WEIGHTS = [ 300, 400, 500, 600, 700, 800, 900 ];
const GOOGLE_FONTS = 'https://fonts.googleapis.com/css2';

const query = ( family: string, weights: number[] ) =>
	`family=${ encodeURIComponent( family ).replace( /%20/g, '+' ) }:wght@${ weights.join( ';' ) }`;

/** The weights Google Fonts serves a family in, none when it does not serve the family. */
export async function servedWeights( family: string, signal?: AbortSignal ): Promise< number[] > {
	const served = await Promise.all(
		WEIGHTS.map( async ( weight ) => {
			const response = await fetch( `${ GOOGLE_FONTS }?${ query( family, [ weight ] ) }`, {
				signal,
			} );
			if ( response.status >= 500 ) {
				throw new Error( `Google Fonts answered HTTP ${ response.status } for ${ family }.` );
			}
			return response.ok;
		} )
	);
	return WEIGHTS.filter( ( _, index ) => served[ index ] );
}

/** A Google Fonts stylesheet for every face the tokens and the manifest name. */
export function fontsHref( tokens: BrandTokens, manifest?: FontManifest | null ): string {
	const families = new Map< string, Set< number > >();
	const add = ( face: { family: string; weights: number[] } | undefined ) => {
		if ( face ) {
			families.set(
				face.family,
				new Set( [ ...( families.get( face.family ) ?? [] ), ...face.weights ] )
			);
		}
	};
	for ( const face of Object.values( tokens.typography.fontFamilies ) ) {
		add( face && { family: face.family, weights: [ face.weight ] } );
	}
	add( manifest?.display );
	add( manifest?.body );
	return `${ GOOGLE_FONTS }?${ [ ...families ]
		.map( ( [ family, weights ] ) =>
			query(
				family,
				[ ...weights ].sort( ( a, b ) => a - b )
			)
		)
		.join( '&' ) }&display=block`;
}
