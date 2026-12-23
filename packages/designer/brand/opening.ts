import { fontsHref } from '../fonts';
import { askJson } from '../json';
import * as pixels from '../pixels';
import { openingWords, type Concept } from './concepts';
import { describeTokens } from './describe';
import {
	BRAND_BOARD_GUIDANCE,
	BRAND_MARK_GUIDANCE,
	COMPOSITION_INSTRUCTIONS,
	compositionAndCraft,
	IMAGE_COMPOSITION_GUIDANCE,
	IMAGE_STYLE_GUIDANCE,
	TYPE_SPECIMEN_GUIDANCE,
} from './paint-prompts';
import type { BrandTokens, FontManifest } from '../tokens';
import type { Capabilities } from '../types';
import type { PaintedBrand } from './index';

const CANVAS = { width: 1536, height: 1024 };
const SPECIMEN = { width: 1200, height: 480 };

/** The brand's two faces set in black on white, for a painter to draw its letters from. */
async function typeSpecimen( caps: Capabilities, tokens: BrandTokens, fonts: FontManifest ) {
	const { fontFamilies, letterSpacing } = tokens.typography;
	const { display, body } = fontFamilies;
	const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${ fontsHref(
		tokens,
		fonts
	) }"><style>body{margin:0;background:#fff;color:#000}div{box-sizing:border-box;width:${
		SPECIMEN.width
	}px;height:${ SPECIMEN.height }px;padding:48px}p{margin:0 0 24px}.d{font:${
		display.weight
	} 104px/1.1 "${ display.family }";letter-spacing:${ letterSpacing.display }em}.b{font:${
		body.weight
	} 32px/1.4 "${
		body.family
	}"}</style><div><p class="d">Hamburg &amp; Rags</p><p class="d">Quietly 0123</p><p class="b">Reading copy is set in this face: the quick brown fox jumps over the lazy dog, 0123456789.</p></div>`;
	const [ { png } ] = await caps.render( {
		html,
		views: [ [ SPECIMEN.width, SPECIMEN.height ] ],
		signal: caps.signal,
	} );
	return png;
}

/** The layout an idea asks for, without the prose around it; the whole idea when it can't be read. */
async function layoutOf( caps: Capabilities, { direction }: Concept, words: string ) {
	try {
		return await askJson(
			caps,
			{
				operation: 'composition',
				instructions: COMPOSITION_INSTRUCTIONS,
				messages: [
					{
						role: 'user',
						content: `Direction:\n${ direction }\n\nThe hero's words, the only words it sets:\n${ words }\n\nReturn only JSON: {"composition":"string"}`,
					},
				],
				maxTokens: 4000,
			},
			( value ) => {
				const { composition } = value as { composition?: unknown };
				if ( typeof composition !== 'string' || ! composition.trim() ) {
					throw new Error( 'composition must be a string' );
				}
				return compositionAndCraft( composition );
			}
		);
	} catch {
		caps.signal?.throwIfAborted();
		return direction;
	}
}

/** An idea painted as the opening of the page, from its brand's board and with exactly the words given. */
export async function paintOpening(
	caps: Capabilities,
	{
		concept,
		brand: { tokens, fonts, board, pictures, devices, mark },
		brief,
		siteName,
		navigation,
	}: {
		concept: Concept;
		brand: PaintedBrand;
		brief: string;
		siteName: string;
		navigation: string[];
	}
): Promise< Uint8Array > {
	const { display, body } = tokens.typography.fontFamilies;
	const words = openingWords( siteName, navigation, concept.opening );
	const reference = ( name: string, bytes: Uint8Array | undefined, description: string ) =>
		bytes ? [ { name, bytes, mediaType: pixels.mediaTypeOf( bytes ), description } ] : [];
	const references = [
		...reference(
			'brand-board',
			board,
			`The brand board of the site: ${ tokens.imagery } ${ tokens.motifs }`
		),
		...reference( 'brand-flair', devices, `The brand's graphic devices: ${ tokens.motifs }` ),
		...reference( 'brand-imagery', pictures, `The brand's pictures: ${ tokens.imagery }` ),
		...reference( 'brand-mark', mark, `The logo of ${ siteName }.` ),
		...reference(
			'type-specimen',
			await typeSpecimen( caps, tokens, fonts ),
			`A type specimen: ${ display.family } ${ display.weight } above ${ body.family } ${ body.weight }.`
		),
	];
	const painting = await caps.paint( {
		operation: `opening:${ concept.name }`,
		prompt: [
			`Original business brief:\n${ brief }`,
			`Approved creative direction, verbatim:\n${ await layoutOf( caps, concept, words ) }`,
			`Design tokens fixed by the concept (hold every value; the direction's prose never overrides a token):\n${ describeTokens(
				tokens
			) }`,
			`Target canvas aspect ratio: 3:2 (${ CANVAS.width }x${ CANVAS.height }).`,
			IMAGE_STYLE_GUIDANCE,
			IMAGE_COMPOSITION_GUIDANCE,
			BRAND_BOARD_GUIDANCE,
			`The attached images, in order: ${ references.map( ( { name } ) => name ).join( ', ' ) }.`,
			...( mark ? [ BRAND_MARK_GUIDANCE ] : [] ),
			TYPE_SPECIMEN_GUIDANCE,
			`Hero copy: these are the only words the hero sets, whatever the direction above quotes or describes. Each quoted string is set exactly once, verbatim, in the case it is written here, and no other words appear${
				mark ? '; the brand name is set by its logo' : ''
			}:\n${ words }`,
		].join( '\n\n' ),
		size: `${ CANVAS.width }x${ CANVAS.height }`,
		quality: 'medium',
		references,
		signal: caps.signal,
	} );
	return pixels.png( pixels.resizeToWidth( await pixels.decode( painting ), CANVAS.width ) );
}
