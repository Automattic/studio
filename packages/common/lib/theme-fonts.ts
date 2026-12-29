import { sequential } from './sequential';

/** A theme.json `fontFace` entry. */
export interface ThemeFontFace {
	fontFamily: string;
	fontStyle: string;
	fontWeight: string;
	src: string[];
	unicodeRange?: string;
}

interface StylesheetFace {
	family: string;
	style: string;
	weights: number[];
	url: string;
	unicodeRange?: string;
	subset?: string;
}

// Google Fonts only serves woff2 files split into unicode-range subsets to
// browsers it recognizes; other clients get one full TrueType file per weight.
// A browser is recognized as it is, and Google Fonts refuses a request whose
// User-Agent a page set itself.
const STYLESHEET_HEADERS: HeadersInit | undefined =
	'document' in globalThis || 'WorkerGlobalScope' in globalThis
		? undefined
		: {
				'User-Agent':
					'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
		  };

export const slugify = ( name: string ) =>
	name
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-+|-+$/g, '' );

export async function fetchOk( url: string, init?: RequestInit ): Promise< Response > {
	const response = await fetch( url, init );
	if ( ! response.ok ) {
		throw new Error( `${ url } responded with HTTP ${ response.status }` );
	}
	return response;
}

/**
 * Reads the @font-face rules of a Google Fonts stylesheet. Weights that share a
 * file — a variable font — come back as one face.
 */
function parseFontFaces( css: string ): StylesheetFace[] {
	const faces = new Map< string, StylesheetFace >();
	for ( const [ , subsetName, body ] of css.matchAll(
		/(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g
	) ) {
		const read = ( property: string ) =>
			body.match( new RegExp( `${ property }:\\s*([^;]+);` ) )?.[ 1 ].trim();
		const url = body.match( /url\(\s*['"]?([^'")]+)['"]?\s*\)/ )?.[ 1 ];
		const family = read( 'font-family' )?.replace( /^['"]|['"]$/g, '' );
		if ( ! url || ! family ) {
			continue;
		}
		// A Chinese, Japanese, or Korean font comes in slices only their URLs number.
		const subset = subsetName ?? url.match( /\.(\d+)\.woff2$/ )?.[ 1 ];
		const style = read( 'font-style' ) ?? 'normal';
		// One weight, or the range "400 700" a variable font is served with.
		const weights = ( read( 'font-weight' ) ?? '400' ).split( /\s+/ ).map( Number );
		const face = faces.get( `${ url } ${ style }` );
		if ( face ) {
			face.weights.push( ...weights );
		} else {
			faces.set( `${ url } ${ style }`, {
				family,
				style,
				weights,
				url,
				unicodeRange: read( 'unicode-range' ),
				subset,
			} );
		}
	}
	return [ ...faces.values() ];
}

// Opening a connection for each of a few hundred files at once times out.
const MAX_DOWNLOADS = 12;

/**
 * Downloads the font files behind a Google Fonts stylesheet URL into the theme's
 * assets/fonts directory and returns the theme.json `fontFace` entries, keyed by
 * family name, pointing at them. `write` saves a file, creating its folders.
 */
export async function downloadThemeFonts(
	stylesheetUrl: string,
	themeDir: string,
	write: ( file: string, data: Uint8Array ) => Promise< void >
): Promise< Record< string, ThemeFontFace[] > > {
	const response = await fetchOk( stylesheetUrl, { headers: STYLESHEET_HEADERS } );
	const faces = parseFontFaces( await response.text() ).map( ( face ) => {
		const min = Math.min( ...face.weights );
		const max = Math.max( ...face.weights );
		const familySlug = slugify( face.family );
		const fileName = [
			familySlug,
			min === max ? min : `${ min }-${ max }`,
			face.style === 'normal' ? undefined : face.style,
			face.subset,
		]
			.filter( Boolean )
			.join( '-' );
		return {
			...face,
			fontWeight: min === max ? String( min ) : `${ min } ${ max }`,
			file: `assets/fonts/${ familySlug }/${ fileName }.woff2`,
		};
	} );
	if ( ! faces.length ) {
		throw new Error( `${ stylesheetUrl } declares no font files` );
	}

	const download = sequential(
		async ( { url, file }: { url: string; file: string } ) => {
			const data = new Uint8Array( await ( await fetchOk( url ) ).arrayBuffer() );
			await write( `${ themeDir }/${ file }`, data );
		},
		{ concurrent: MAX_DOWNLOADS }
	);
	await Promise.all( faces.map( ( face ) => download( face ) ) );

	const fonts: Record< string, ThemeFontFace[] > = {};
	for ( const face of faces ) {
		( fonts[ face.family ] ??= [] ).push( {
			fontFamily: face.family,
			fontStyle: face.style,
			fontWeight: face.fontWeight,
			src: [ `file:./${ face.file }` ],
			...( face.unicodeRange && { unicodeRange: face.unicodeRange } ),
		} );
	}
	return fonts;
}
