import { compose, crop, decode, encode, resize, type Pixels } from '@studio/images';
import { fontsHref } from '../fonts';
import type { BrandTokens, FontManifest } from '../tokens';
import type { Capabilities, Drawn, Renderer } from '../types';
import { wordsRunTogether } from './measure';
import { offScale, sizeProperties } from './scale';

const DESKTOP = 1280;
const VIEWS: ReadonlyArray< readonly [ number, number ] > = [
	[ 390, 844 ],
	[ 540, 900 ],
	[ 768, 1024 ],
	[ DESKTOP, 800 ],
	[ 1920, 1080 ],
];

/** A part's painting painted again as its pictures alone: what every picture of the page is cut from. */
const PLATE_PROMPT =
	'This is one section of a website design, painted. Paint exactly the same picture again with every piece of website furniture removed: all words, letters and numbers, the logo, buttons, navigation links, and card or panel boxes with their borders and fills. Where any of them was, continue what is behind it (the photograph, the illustration, or the plain ground colour) seamlessly, as if it had never been there. Keep every photograph, illustration, drawn object, ornament and line exactly where it is, at the same size, framing, colour and light. Change nothing else.';

/** The brand's colours as the custom properties the page is written on, each named as the token check names it. */
function colorProperties( tokens: BrandTokens ): string {
	const named = new Map< string, string >();
	for ( const entry of tokens.color.palette ) {
		named.set( `--color-${ entry.slug }`, entry.hex.toLowerCase() );
	}
	for ( const [ role, hex ] of [
		[ 'background', tokens.color.background ],
		[ 'foreground', tokens.color.foreground ],
		[ 'primary', tokens.color.primary ],
		[ 'primary-foreground', tokens.color.primaryForeground ],
	] as const ) {
		if ( ! [ ...named.values() ].includes( hex.toLowerCase() ) ) {
			named.set( `--color-${ role }`, hex.toLowerCase() );
		}
	}
	return `:root{${ [ ...named ]
		.map( ( [ name, value ] ) => `${ name }:${ value }` )
		.join( ';' ) }}`;
}

/** The custom properties a page is written on: the brand's colours, text sizes and section padding. */
export const brandProperties = ( tokens: BrandTokens ) =>
	`${ colorProperties( tokens ) }\n${ sizeProperties( tokens ) }`;

/** The brand's families and weights, as a stylesheet names them. */
export function facesSaid( tokens: BrandTokens, manifest?: FontManifest | null ): string {
	const families = new Map< string, Set< number > >();
	const add = ( family: string, weights: number[] ) => {
		const set = families.get( family ) ?? new Set< number >();
		weights.forEach( ( weight ) => set.add( weight ) );
		families.set( family, set );
	};
	const faces = tokens.typography.fontFamilies;
	add( faces.display.family, [ faces.display.weight, ...( manifest?.display.weights ?? [] ) ] );
	add( faces.body.family, [ faces.body.weight, 400, 700, ...( manifest?.body.weights ?? [] ) ] );
	if ( faces.heading ) {
		add( faces.heading.family, [ faces.heading.weight ] );
	}
	return [ ...families ]
		.map(
			( [ family, weights ] ) =>
				`- font-family: "${ family }" (weights ${ [ ...weights ]
					.sort( ( a, b ) => a - b )
					.join( ', ' ) })`
		)
		.join( '\n' );
}

/** The mean colour of a picture's outer four pixels. */
function edgeColour( { data, width, height }: Pixels ): string {
	const sum = [ 0, 0, 0 ];
	let count = 0;
	for ( let y = 0; y < height; y++ ) {
		for ( let x = 0; x < width; x++ ) {
			if ( x > 3 && y > 3 && x < width - 4 && y < height - 4 ) {
				continue;
			}
			const at = ( y * width + x ) * 4;
			sum[ 0 ] += data[ at ];
			sum[ 1 ] += data[ at + 1 ];
			sum[ 2 ] += data[ at + 2 ];
			count++;
		}
	}
	return `#${ sum
		.map( ( total ) =>
			Math.round( total / Math.max( 1, count ) )
				.toString( 16 )
				.padStart( 2, '0' )
		)
		.join( '' ) }`;
}

const PLATE_CANVAS = { width: 1536, height: 1024 };

/**
 * The painting painted again without its words and controls, so its pictures can be cut whole. None
 * where the painter can't be shown a picture, or fails.
 */
export async function paintPlate(
	caps: Capabilities,
	id: string,
	painting: Pixels
): Promise< Pixels | undefined > {
	const { width, height } = PLATE_CANVAS;
	if ( painting.width !== width || painting.height > height ) {
		return undefined;
	}
	const foot = crop( painting, { x: 0, y: painting.height - 4, width, height: 4 } );
	const canvas = compose( { ...PLATE_CANVAS, background: edgeColour( foot ) }, [
		{ image: painting, x: 0, y: 0 },
	] );
	try {
		const plate = await caps.paint( {
			operation: `plate:${ id }`,
			prompt: PLATE_PROMPT,
			size: `${ width }x${ height }`,
			quality: 'medium',
			references: [ { bytes: await encode( canvas, 'image/png' ), mediaType: 'image/png' } ],
			signal: caps.signal,
		} );
		return crop( resize( await decode( plate ), PLATE_CANVAS ), {
			x: 0,
			y: 0,
			width,
			height: painting.height,
		} );
	} catch {
		caps.signal?.throwIfAborted();
		return undefined;
	}
}

/** A picture cut from a painting at twice its size, with the colour its edges average. */
export async function cutPicture(
	from: Pixels,
	box: { x: number; y: number; width: number; height: number },
	png: boolean
) {
	const picture = crop( from, box );
	const cut = resize( picture, { width: picture.width * 2 } );
	return {
		bytes: await encode( cut, png ? 'image/png' : 'image/jpeg' ),
		edge: edgeColour( cut ),
	};
}

const GAP = 24;
const SHEET = '#888888';

/** Drawings side by side on one sheet, each at its width. */
async function sheet( drawings: readonly ( readonly [ Pixels, number ] )[] ) {
	const fitted = drawings.map( ( [ drawing, width ] ) => resize( drawing, { width } ) );
	let right = 0;
	const layers = fitted.map( ( image ) => {
		const x = right;
		right += image.width + GAP;
		return { image, x, y: 0 };
	} );
	const canvas = {
		width: right - GAP,
		height: Math.max( ...fitted.map( ( { height } ) => height ) ),
		background: SHEET,
	};
	return encode( compose( canvas, layers ), 'image/jpeg', 72 );
}

/** Part of a page drawn at five widths: beside its painting, on the other screens, and measured. */
export async function checkSection(
	render: Renderer,
	section: {
		html: string;
		/** The page's stylesheet, on `brandProperties`. */
		css: string;
		tokens: BrandTokens;
		fonts?: FontManifest | null;
		painting: Uint8Array;
		signal?: AbortSignal;
	}
): Promise< { beside: Uint8Array; screens: Uint8Array; findings: string[] } > {
	// The policy runs none of the page's scripts; `unsafe-eval` is for the browser tool's own measuring.
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-eval'"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${ fontsHref(
		section.tokens,
		section.fonts
	) }"><style>
*,*::before,*::after{box-sizing:border-box}html,body{margin:0;padding:0}img{display:block;max-width:100%}
${ brandProperties( section.tokens ) }
${ section.css }</style></head><body class="home"><div>${ section.html }</div></body></html>`;
	const drawn = await render( {
		html,
		views: VIEWS,
		fullPage: true,
		measure: wordsRunTogether.toString(),
		signal: section.signal,
	} );
	const at = async ( wanted: number ) => {
		const { png, height } = drawn.find( ( { width } ) => width === wanted )!;
		const shot = await decode( png );
		return crop( shot, { x: 0, y: 0, width: shot.width, height } );
	};
	const target = resize( await decode( section.painting ), { width: DESKTOP } );
	const sizes = offScale( section.css );
	const said = ( { width, screen, height, overflow, measured }: Drawn ) =>
		[
			`${ width }px wide: ${ height }px tall on a ${ screen }px screen`,
			...( width === DESKTOP ? [ `painted ${ target.height }px tall` ] : [] ),
			...( overflow > 1 ? [ `scrolls ${ overflow }px sideways` ] : [] ),
			...( measured.length ? [ `words run into each other: ${ measured.join( '; ' ) }` ] : [] ),
		].join( ', ' );
	return {
		beside: await sheet( [
			[ target, 1000 ],
			[ await at( DESKTOP ), 1000 ],
		] ),
		screens: await sheet( [
			[ await at( 390 ), 390 ],
			[ await at( 768 ), 600 ],
			[ await at( 1920 ), 960 ],
		] ),
		findings: [
			...drawn.map( said ),
			...( sizes.length ? [ `Text sized outside --text-*: ${ sizes.join( '; ' ) }` ] : [] ),
		],
	};
}
