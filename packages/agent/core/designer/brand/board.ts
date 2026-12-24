import { contrast, mix } from '../colour';
import { toBase64 } from '@studio/agent/core/bytes';
import { fontsHref } from '../fonts';
import * as pixels from '../pixels';
import { documentPart } from './document';
import { coloursByJob, type Ground } from './palette';
import { BOARD_GROUND, PANEL, paintedPanels, type PaintedPanel } from './panel-prompts';
import { cutOut } from './mark';
import { chromeFace, headingFace } from './type';
import type { BrandTokens, FontManifest } from '../tokens';
import type { Capabilities } from '../types';

/** A card as the board shows it: half the size its painter works at. */
const CARD = { width: PANEL.width / 2, height: PANEL.height / 2 };
const COLUMNS = 3;
const ROWS = 3;

/** One card of a drawn board, counted from its top left. */
export function cardOf( board: pixels.Pixels, index: number ): pixels.Pixels {
	const gap = Math.round( ( board.width - CARD.width * COLUMNS ) / ( COLUMNS + 1 ) );
	return pixels.crop(
		board,
		gap + ( index % COLUMNS ) * ( CARD.width + gap ),
		gap + Math.floor( index / COLUMNS ) * ( CARD.height + gap ),
		CARD.width,
		CARD.height
	);
}

const escaped = ( text: string ) =>
	text.replace( /&/g, '&amp;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' );

const CASE: Record< string, string > = {
	lower: 'lowercase',
	upper: 'uppercase',
	title: 'capitalize',
};

function colourCard( tokens: BrandTokens ): string {
	const { grounds, marks } = coloursByJob( tokens );
	const row = ( entries: { hex: string; ink: string }[], share: number ) =>
		entries.length
			? `<div class="row" style="flex:${ share }">${ entries
					.map( ( { hex, ink } ) => `<i style="background:${ hex };color:${ ink }"></i>` )
					.join( '' ) }</div>`
			: '';
	return `<div class="colour">${ row( grounds, 68 ) }${ row( marks, 32 ) }</div>`;
}

function typeCard( { typography }: BrandTokens, page: Ground, contrastGround: Ground ): string {
	const { display, body } = typography.fontFamilies;
	const heading = headingFace( typography, 3 );
	const faces = [ display, heading, body ].filter(
		( face, index, all ) =>
			all.findIndex( ( other ) => other.family === face.family && other.weight === face.weight ) ===
			index
	);
	return `<div class="type"><div style="background:${ contrastGround.hex };color:${
		contrastGround.ink
	}"><b style="font:${ display.weight } 230px/1 '${
		display.family
	}'">Aa</b></div><div style="background:${ page.hex };color:${ page.ink }">${ faces
		.map(
			( { family, weight } ) =>
				`<p style="font:${ weight } ${ Math.min(
					52,
					Math.floor( 560 / family.length )
				) }px/1.15 '${ family }'">${ escaped( family ) }<small style="font:${
					body.weight
				} 16px/1.6 '${ body.family }'">${ weight }</small></p>`
		)
		.join( '' ) }</div></div>`;
}

function elementsCard( tokens: BrandTokens, page: Ground, contrastGround: Ground ): string {
	const { typography, spacing } = tokens;
	const spec = tokens.chrome.spec!;
	const { body } = typography.fontFamilies;
	const face = ( { family, weight }: { family: string; weight: number }, size: number ) =>
		`font:${ weight } ${ size }px/1.45 '${ family }';`;
	const button = ( fill: string | null, label: string, border: string | null ) =>
		`<span style="${ face(
			{ ...chromeFace( typography, spec.button.face ), weight: spec.button.weight },
			typography.fontSizes.button
		) }text-transform:${ CASE[ spec.button.casing ] ?? 'none' };background:${
			fill ?? 'transparent'
		};color:${ label };${
			border
				? `box-shadow:inset 0 0 0 ${ Math.max( 1, spec.button.borderWidth ) }px ${ border };`
				: ''
		}border-radius:${ spec.button.radius }px;padding:${ spec.button.paddingY }px ${
			spec.button.paddingX
		}px">Button label</span>`;
	const band = ( { hex, ink }: Ground, primary: string ) => {
		const link = spec.link.color && contrast( spec.link.color, hex ) >= 4.5 ? spec.link.color : ink;
		return `<div style="background:${ hex };color:${ ink };gap:${
			spacing.componentGap
		}px"><p style="${ face(
			body,
			typography.fontSizes.body
		) }">Reading copy at the body size holds this measure for a line, with <u style="font-weight:${
			spec.link.weight
		};color:${ link };text-decoration-thickness:${ spec.link.underline }px;text-underline-offset:${
			spec.link.offset
		}px">a text link</u>.</p><p>${ primary }${ button(
			null,
			ink,
			mix( hex, ink, 0.3 )
		) }</p></div>`;
	};
	return `<div class="elements">${ band(
		page,
		button( spec.button.fill, spec.button.label, spec.button.border )
	) }${ band(
		contrastGround,
		button( spec.buttonOnContrast.fill, spec.buttonOnContrast.label, spec.buttonOnContrast.border )
	) }</div>`;
}

export interface BrandBoard {
	/** A JPEG. */
	board: Uint8Array;
	/** The cards an opening is built from, each as large as it was painted. */
	pictures?: Uint8Array;
	devices?: Uint8Array;
	/** The logo alone, on nothing: a PNG. */
	mark?: Uint8Array;
	unpainted: string[];
}

/**
 * The brand on one sheet of nine cards: its colours, type and controls drawn from the tokens, and
 * its people, places, logo, devices, icons and surfaces painted from its design document.
 */
export async function paintBoard(
	caps: Capabilities,
	{
		tokens,
		fonts,
		designMd,
		...about
	}: {
		tokens: BrandTokens;
		fonts: FontManifest;
		designMd: string;
		siteName: string;
		brief: string;
		direction: string;
	}
): Promise< BrandBoard > {
	const unpainted: string[] = [];
	const kept: Pick< BrandBoard, 'pictures' | 'devices' | 'mark' > = {};
	const panels = paintedPanels( { tokens, ...about } );
	const paintCard = async ( { id, prompt, reads, ground, bleeds }: PaintedPanel ) => {
		try {
			const bytes = await caps.paint( {
				operation: `board:${ id }`,
				prompt: `${ prompt }\n\nDesign document:\n${ documentPart( designMd, reads ) }`,
				size: `${ PANEL.width }x${ PANEL.height }`,
				quality: 'medium',
				signal: caps.signal,
			} );
			const painting = pixels.flatten( await pixels.decode( bytes ), ground.hex );
			const picture = bleeds ? pixels.withoutMargin( painting ) : painting;
			if ( id === 'devices' || id === 'pictures' ) {
				kept[ id ] = await pixels.jpeg( picture );
			} else if ( id === 'logo' ) {
				const mark = cutOut( picture );
				kept.mark = mark && ( await pixels.png( mark ) );
			}
			const shown = await pixels.jpeg( pixels.resizeToWidth( picture, CARD.width ) );
			return `<img src="data:image/jpeg;base64,${ toBase64( shown ) }" alt="">`;
		} catch ( error ) {
			caps.signal?.throwIfAborted();
			unpainted.push( `${ id }: ${ error instanceof Error ? error.message : String( error ) }` );
			return `<div style="background:${ ground.hex }"></div>`;
		}
	};
	const painted = await Promise.all( panels.map( paintCard ) );
	if ( unpainted.length === panels.length ) {
		throw new Error( `The brand board could not be painted. ${ unpainted[ 0 ] }` );
	}

	const { page, contrastGround } = coloursByJob( tokens );
	const gap = Math.round( tokens.spacing.componentGap / 2 );
	const width = CARD.width * COLUMNS + gap * ( COLUMNS + 1 );
	const height = CARD.height * ROWS + gap * ( ROWS + 1 );
	const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${ fontsHref(
		tokens,
		fonts
	) }"><style>
body{margin:0}p{margin:0}
main{box-sizing:border-box;width:${ width }px;height:${ height }px;display:grid;grid-template:repeat(${ ROWS },${
		CARD.height
	}px)/repeat(${ COLUMNS },${
		CARD.width
	}px);gap:${ gap }px;padding:${ gap }px;background:${ BOARD_GROUND }}
main>*{width:100%;height:100%;overflow:hidden}main>img{display:block;object-fit:cover}
.colour{display:flex;flex-direction:column}.row{display:flex}.row i{flex:1;display:grid;place-items:center}.row i::after{content:"";width:44px;height:44px;border-radius:50%;background:currentColor}
.type{display:grid;grid-template-columns:1fr 1fr}.type>*{display:flex;flex-direction:column;justify-content:center;overflow:hidden}.type>:first-child{align-items:center}.type b{white-space:nowrap}.type>:last-child{gap:32px;padding:0 40px}.type p{white-space:nowrap}.type small{display:block;opacity:.72}
.elements{display:grid;grid-template-rows:1fr 1fr}.elements>*{display:flex;flex-direction:column;justify-content:center;padding:0 64px}.elements p:last-child{display:flex;gap:16px}.elements span{white-space:nowrap}
</style><main>${ [
		colourCard( tokens ),
		typeCard( tokens, page, contrastGround ),
		elementsCard( tokens, page, contrastGround ),
		...painted,
	].join( '' ) }</main>`;
	const [ { png } ] = await caps.render( {
		html,
		views: [ [ width, height ] ],
		signal: caps.signal,
	} );
	return { board: await pixels.jpeg( await pixels.decode( png ) ), ...kept, unpainted };
}
