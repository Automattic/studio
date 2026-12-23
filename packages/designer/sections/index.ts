import type { BrandTokens } from '../tokens';
import { askJson, strings } from '../json';
import { sectionFoot } from '../pixels/band';
import * as pixels from '../pixels';
import type { Capabilities } from '../types';
import {
	describePageIdentity,
	SECTION_DIRECTOR_INSTRUCTIONS,
	sectionDirectorPrompt,
	type DirectedSection,
	type LivePosts,
	type SectionRequest,
	type SectionWords,
} from './director-prompts';
import { sectionWholePrompt } from './paint-prompts';

export type { DirectedSection, LivePosts, SectionRequest, SectionWords };

export interface Identity {
	tokens: BrandTokens;
	designMd: string;
	/** The brand board, as a JPEG. */
	board: Uint8Array;
	/** The page's approved opening. */
	hero: Uint8Array;
	brief: string;
}

const CANVAS = { width: 1536, height: 1024 };

const HERO_HAND =
	"It shows the page's hand: its scale of type, its weight, how its pictures look and how its controls are drawn. Belong beside it; never repeat its arrangement, its subjects or its words.";

function checkDirected( value: unknown ): Omit< DirectedSection, 'copy' > {
	const section = value as Partial< DirectedSection >;
	for ( const key of [ 'role', 'goal', 'ground', 'beat', 'carries', 'scene' ] as const ) {
		if ( typeof section[ key ] !== 'string' || ! section[ key ] ) {
			throw new Error( `${ key } must be a non-empty string` );
		}
	}
	return {
		role: section.role!,
		goal: section.goal!,
		ground: section.ground!,
		beat: section.beat!,
		carries: section.carries!,
		scene: section.scene!,
		photograph:
			typeof section.photograph === 'string' && section.photograph ? section.photograph : null,
		treatmentLevel: [ 1, 2, 3 ].includes( Number( section.treatmentLevel ) )
			? ( Number( section.treatmentLevel ) as 1 | 2 | 3 )
			: 2,
		edgePadding: {
			top: section.edgePadding?.top !== false,
			bottom: section.edgePadding?.bottom !== false,
		},
		height: section.height === 'compact' || section.height === 'tall' ? section.height : 'standard',
		assumptions: strings( section.assumptions ),
	};
}

/** What one section looks like, decided against the identity: its board, its document and its tokens. */
export async function directSection(
	caps: Capabilities,
	identity: Identity,
	request: SectionRequest
): Promise< DirectedSection > {
	const shared = [
		"The attached board.jpg is the site's brand board: its colours, type and controls, its people and places, its logo, graphic devices, icons and surfaces. It is a specimen sheet, not a page layout; its placeholder words, subjects and arrangement are not to be repeated.",
		`The attached hero is the page's approved opening. ${ HERO_HAND }`,
		`Design document, the brand's contract that the board was drawn from; hold every value it states:\n${ identity.designMd }`,
	].join( '\n\n' );
	const directed = await askJson(
		caps,
		{
			operation: `section-direct:${ request.ask.slice( 0, 40 ) }`,
			instructions: SECTION_DIRECTOR_INSTRUCTIONS,
			messages: [
				{
					role: 'user',
					content: [
						{ type: 'image', bytes: identity.board, mediaType: 'image/jpeg' },
						{
							type: 'image',
							bytes: identity.hero,
							mediaType: pixels.mediaTypeOf( identity.hero ),
						},
						{ type: 'text', text: shared },
						{
							type: 'text',
							text: sectionDirectorPrompt(
								request,
								describePageIdentity( identity.tokens ),
								identity.brief
							),
						},
					],
				},
			],
			maxTokens: 8000,
		},
		checkDirected
	);
	return { ...directed, copy: request.words };
}

/** A section's words as its painter sets them. */
export function sectionWords( { copy }: Pick< DirectedSection, 'copy' > ): string {
	return [
		...( copy.headline ? [ `Headline: ${ JSON.stringify( copy.headline ) }` ] : [] ),
		...copy.body.map( ( line ) => `Line: ${ JSON.stringify( line ) }` ),
		...copy.items.flatMap( ( item ) => [
			`Item title: ${ JSON.stringify( item.title ) }`,
			...( item.text ? [ `Item text: ${ JSON.stringify( item.text ) }` ] : [] ),
		] ),
		...copy.actions.map( ( action ) => `Button: ${ JSON.stringify( action ) }` ),
	].join( '\n' );
}

/**
 * A section painted whole on a canvas taller than it, the brand board beside it, and cut at its
 * foot: above the magenta band, or below its last mark on its own ground. Painted once more when
 * its first painting leaves no foot; a second miss keeps the whole canvas, which is said.
 */
export async function paintSection(
	caps: Capabilities,
	identity: Identity,
	direction: DirectedSection
): Promise< { painting: Uint8Array; cut: 'band' | 'ground' | 'uncut'; paintings: number } > {
	const words = sectionWords( direction );
	// Only beside a section with a photograph: with none to paint, a painter repaints the opening's.
	const hero = direction.photograph
		? {
				name: 'hero',
				bytes: identity.hero,
				mediaType: pixels.mediaTypeOf( identity.hero ),
				description: `The page's approved opening, in the look the design document below specifies. ${ HERO_HAND }`,
		  }
		: undefined;
	const paint = async ( again: boolean ) => {
		const bytes = await caps.paint( {
			operation: `section-paint${ again ? '-again' : '' }:${ direction.role }`,
			prompt: sectionWholePrompt( {
				index: `A section (${ direction.role })`,
				scene: direction.scene,
				photograph: direction.photograph,
				ground: direction.ground,
				words,
				placed: false,
				width: CANVAS.width,
				height: CANVAS.height,
				designMd: identity.designMd,
				hero: hero && HERO_HAND,
				again,
			} ),
			size: `${ CANVAS.width }x${ CANVAS.height }`,
			quality: 'medium',
			references: [
				{
					name: 'board.jpg',
					bytes: identity.board,
					mediaType: 'image/jpeg',
					description:
						'The brand board: its colours, type and controls, its imagery, logo, graphic devices, icons and surfaces, all as the design document below specifies them.',
				},
				...( hero ? [ hero ] : [] ),
			],
			signal: caps.signal,
		} );
		const image = pixels.resizeToWidth( await pixels.decode( bytes ), CANVAS.width );
		return { image, foot: sectionFoot( pixels.rgb( image ), image.width, image.height ) };
	};
	let painting = await paint( false );
	let paintings = 1;
	if ( ! painting.foot ) {
		painting = await paint( true );
		paintings = 2;
	}
	const { image, foot } = painting;
	const rows = foot?.rows ?? image.height;
	return {
		painting: await pixels.png( pixels.crop( image, 0, 0, image.width, rows ) ),
		cut: foot?.by ?? 'uncut',
		paintings,
	};
}
