import { googleFontsUrl } from '@studio/design-md';
import type { BrandTokens, FontManifest } from './tokens';

const WEIGHTS = [ 300, 400, 500, 600, 700, 800, 900 ];

/** The weights Google Fonts serves a family in, none when it does not serve the family. */
export async function servedWeights( family: string, signal?: AbortSignal ): Promise< number[] > {
	const served = await Promise.all(
		WEIGHTS.map( async ( weight ) => {
			const url = googleFontsUrl( [ { fontFamily: family, fontWeight: weight } ] );
			if ( ! url ) {
				return false;
			}
			const response = await fetch( url, { signal } );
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
	const faces = [
		...Object.values( tokens.typography.fontFamilies ).map(
			( face ) => face && { family: face.family, weights: [ face.weight ] }
		),
		manifest?.display,
		manifest?.body,
	].filter( ( face ) => face !== undefined );
	const styles = faces.flatMap( ( { family, weights } ) =>
		weights.map( ( weight ) => ( { fontFamily: family, fontWeight: weight } ) )
	);
	return googleFontsUrl( styles, 'block' ) ?? '';
}
