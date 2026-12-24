import * as pixels from '../pixels';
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

const PLATE_CANVAS = { width: 1536, height: 1024 };

/**
 * The painting painted again without its words and controls, so its pictures can be cut whole. None
 * where the painter can't be shown a picture, or fails.
 */
export async function paintPlate(
	caps: Capabilities,
	id: string,
	painting: pixels.Pixels
): Promise< pixels.Pixels | undefined > {
	const { width, height } = PLATE_CANVAS;
	if ( painting.width !== width || painting.height > height ) {
		return undefined;
	}
	const foot = pixels.crop( painting, 0, painting.height - 4, width, 4 );
	const canvas = pixels.blank( width, height, pixels.edgeColour( foot ) );
	pixels.paste( canvas, painting, 0, 0 );
	try {
		const plate = await caps.paint( {
			operation: `plate:${ id }`,
			prompt: PLATE_PROMPT,
			size: `${ width }x${ height }`,
			quality: 'medium',
			references: [ { bytes: await pixels.png( canvas ), mediaType: 'image/png' } ],
			signal: caps.signal,
		} );
		return pixels.crop(
			pixels.resize( await pixels.decode( plate ), width, height ),
			0,
			0,
			width,
			painting.height
		);
	} catch {
		caps.signal?.throwIfAborted();
		return undefined;
	}
}

/** A picture cut from a painting at twice its size, with the colour its edges average. */
export async function cutPicture(
	from: pixels.Pixels,
	box: { x: number; y: number; width: number; height: number },
	png: boolean
) {
	const x = Math.max( 0, Math.min( from.width - 1, Math.round( box.x ) ) );
	const y = Math.max( 0, Math.min( from.height - 1, Math.round( box.y ) ) );
	const width = Math.max( 1, Math.min( from.width - x, Math.round( box.width ) ) );
	const height = Math.max( 1, Math.min( from.height - y, Math.round( box.height ) ) );
	const cut = pixels.resize( pixels.crop( from, x, y, width, height ), width * 2, height * 2 );
	return {
		bytes: png ? await pixels.png( cut ) : await pixels.jpeg( cut ),
		edge: pixels.edgeColour( cut ),
	};
}

const GAP = 24;
const SHEET = '#888888';

/** Drawings side by side on one sheet, each at its width. */
async function sheet( drawings: readonly ( readonly [ pixels.Pixels, number ] )[] ) {
	const fitted = drawings.map( ( [ drawing, width ] ) => pixels.resizeToWidth( drawing, width ) );
	const canvas = pixels.blank(
		fitted.reduce( ( sum, { width } ) => sum + width + GAP, -GAP ),
		Math.max( ...fitted.map( ( { height } ) => height ) ),
		SHEET
	);
	let left = 0;
	for ( const drawing of fitted ) {
		pixels.paste( canvas, drawing, left, 0 );
		left += drawing.width + GAP;
	}
	return pixels.jpeg( canvas, 72 );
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
		const shot = await pixels.decode( png );
		return pixels.crop( shot, 0, 0, shot.width, Math.max( 1, Math.min( height, shot.height ) ) );
	};
	const target = pixels.resizeToWidth( await pixels.decode( section.painting ), DESKTOP );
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
