import type { BrandTokens } from '../tokens';
import { coloursByJob, type Ground } from './palette';

export const PANEL = { width: 1536, height: 1024 };
/** The hairline between the board's cards, and between the two tiles of one. */
export const BOARD_GROUND = '#ececec';

const COMMON = `You are painting one panel of a brand reference card for the design system described in the document below; there is no hero, so the document is the whole source and its principles decide everything it leaves unstated. The panel is a specimen for the designers of the site's other sections: it must show the identity exactly as the design document below defines it, in the identity's own hand, and nothing else. It is not a page and not a layout: no navigation, no captions, no labels, no names, no descriptions, no hex codes. Where a panel needs words, they are neutral placeholder words: never the brand name, never the hero's headline or copy, never a slogan. Hold every value in the document: the two typefaces and only those, the palette and only those colours, the sizes, the radii, the border colour and width, the spacing scale. Keep the painting sharp and legible at reference scale. The panel fills its whole canvas edge to edge: its ground runs to every edge with no margin, no frame, no border, no drop shadow and no rounded corners around the panel; only the elements inside it are inset, by the gutter and padding the document gives.`;

const ONE_HAIRLINE =
	'no margin around the pair, no frame, no outline, no rounded corners, no shadow, and no ground showing anywhere but that one hairline.';

export type PaintedPanel = {
	id: string;
	prompt: string;
	/** The parts of the design document its painter is shown, beyond the colours. */
	reads: string[];
	/** What the card is left as when it can't be painted. */
	ground: Ground;
	/** Whether its pictures run to its edges, so a margin around them is cut away. */
	bleeds: boolean;
};

/** The cards of the board a painter draws, each with what it is told. */
export function paintedPanels( {
	tokens,
	siteName,
	brief,
	direction,
}: {
	tokens: BrandTokens;
	siteName: string;
	brief: string;
	direction: string;
} ): PaintedPanel[] {
	const { page, grounds, contrastGround, apart } = coloursByJob( tokens );
	const { icons, imagery, motifs, spacing } = tokens;
	const gap = spacing.componentGap;
	const business = JSON.stringify( brief.slice( 0, 500 ) );
	const name = JSON.stringify( siteName );

	const sideBySide = ( tiles: string ) =>
		`Composition: two upright ${ tiles } side by side, each exactly ${ Math.round(
			( PANEL.width - gap ) / 2
		) }px wide and the full ${
			PANEL.height
		}px height of the panel, parted by one vertical hairline of flat ${ BOARD_GROUND } exactly ${ gap }px wide, the same hairline this board leaves between its cards. Both run right up to the top and bottom edges and to their own outer edge: ${ ONE_HAIRLINE }`;
	const stacked = ( tiles: string ) =>
		`Composition: two wide ${ tiles } stacked one above the other, each the full ${
			PANEL.width
		}px width of the panel, edge to edge, and exactly ${ Math.round(
			( PANEL.height - gap ) / 2
		) }px tall, parted by one horizontal hairline of flat ${ BOARD_GROUND } exactly ${ gap }px wide, the same hairline this board leaves between its cards. Both run right up to the left and right edges and to their own outer edge: ${ ONE_HAIRLINE }`;
	const pictures = ( held: string, composition: string ) =>
		`Panel: imagery, people. The imagery language as this identity shoots it, each picture treated exactly this way: ${ imagery } The people are the customers this business serves, as its brief describes: ${ business }. ${ held } ${ composition } Each picture is a different subject and crop, none repeated. Where a picture's own ground shows, it is a section ground from the palette other than the page ground. No words.`;

	const iconHand = ! icons
		? 'choose one hand to fit this identity as the document describes it, then hold it across all eight: line icons at one stroke weight, solid silhouettes, or duotone; a soft, rounded, playful identity takes rounded strokes or soft solids, a sharp editorial one takes crisp strokes or hard-edged solids. Outline is not the default; the identity decides'
		: `${ icons.style } icons, ${
				icons.style === 'solid'
					? 'filled silhouettes with no outlines and no interior strokes'
					: icons.style === 'line'
					? `outlines only at a ${ icons.strokeWidth }px stroke with no fills`
					: 'two flat tones, a dark shape with a lighter shape'
		  }, ${ icons.corners } corners`;

	const panels: PaintedPanel[] = [
		{
			id: 'pictures',
			ground: apart,
			bleeds: true,
			reads: [ 'Overview', 'Imagery' ],
			prompt: pictures(
				'These two are held close: one subject each, near enough to read, filling its own upright frame.',
				sideBySide( 'pictures' )
			),
		},
		{
			id: 'logo',
			ground: apart,
			bleeds: false,
			reads: [ 'Overview', 'Shapes', "Do's and Don'ts" ],
			prompt: `Panel: the logo. You are a senior identity designer at a studio known for restraint, designing the logo for ${ name }. The brief: ${ business }. The creative direction of the site: ${ JSON.stringify(
				direction.slice( 0, 600 )
			) }. Design one logo built on one idea, reduced until nothing can be removed: either a wordmark whose letterforms carry a single deliberate craft detail, a ligature, a cut, a modified counter, a weight shift, a considered spacing, in a face that fits the identity; or a simple geometric or abstract symbol that holds at sixteen pixels, made of a few shapes, with a wordmark beside it. It must work in one flat colour. It must not be a mascot, a cartoon, a face, a literal illustration of the product, clip art, a badge with text around a circle, a gradient, a 3D effect, a shadow, an outline effect, or anything that looks like an emoji. Show the logo once: the primary lockup, large and centred in the panel with generous space around it, and nothing beneath it. The whole panel is one flat field of ${
				apart.name
			} ${ apart.hex } edge to edge, and every part of the logo is in ${
				apart.ink
			}, with at most one accent from the palette. Nothing else: no tagline, no other words, no interface, no swatches.`,
		},
		{
			id: 'devices',
			ground: contrastGround,
			bleeds: true,
			reads: [ 'Shapes', 'Imagery', 'Devices' ],
			prompt: `Panel: flair. You are the identity's designer inventing the finishing details that give its sections character, the things a good designer adds beyond type and pictures. They come from this identity's own material and vernacular, in the spirit of these devices: ${ motifs } Show two of them: no two share a silhouette or are the same shape in another colour, and none is a stock default, no leaf or blob mask, no dot grid, no plain underline, no badge, unless the direction itself names it; what the identity is made of decides what they are. Nothing here is a picture the identity's own imagery panel could hold: no desks, no rooms, no landscapes, no products, no hands, nothing with a story in it. Both of these two are drawn, never photographed: a graphic device alone in its tile with air around it. ${ sideBySide(
				'tiles'
			) } No tile is repeated at another size. Each drawn tile's ground is one of the identity's grounds, ${ grounds
				.map( ( ground ) => `${ ground.name } ${ ground.hex }` )
				.join(
					', '
				) }, and no accent is ever a tile ground: an accent appears only on a mark, a stroke or a control, in the small share the identity gives it. Never people, a subject anyone could name, colour swatches, palette tiles, letters, words, numbers, an Aa specimen, a logo or a wordmark, or interface such as forms, cards or buttons; a headline is shown only as a greyed bar shape where a detail needs one.`,
		},
		{
			id: 'places',
			ground: contrastGround,
			bleeds: true,
			reads: [ 'Overview', 'Imagery' ],
			prompt: pictures(
				'These two are the wider view: the place, the room, the street, the country, the light on a whole scene, never a close portrait and never the same subject as a picture held close.',
				stacked( 'pictures' )
			),
		},
		{
			id: 'icons',
			ground: page,
			bleeds: false,
			reads: [ 'Shapes', 'Icons' ],
			prompt: `Panel: iconography. The panel is split down the middle into two equal halves, edge to edge with no gap: the left half is the page ground ${
				page.hex
			}, the right half is the contrast ground ${
				contrastGround.hex
			}. In each half, four icons for the subjects this business deals with, eight different icons in all, four on the left and four others on the right, none repeated. The business: ${ business }. Each icon is drawn to fit an invisible square box of exactly ${
				icons?.sizes.feature ?? 56
			}px on this ${
				PANEL.width
			}px wide panel, every box the same size, and the four boxes are stacked in a single column with twice the component gap, ${
				gap * 2
			}px, between them, the column centred in its half both ways with generous empty ground around it. On the left they are in ${
				page.ink
			}; on the right they are in ${
				contrastGround.ink
			}. Nothing else: no text, no markers, no badges. The hand comes from the identity itself: ${ iconHand }.`,
		},
		{
			id: 'surfaces',
			ground: apart,
			bleeds: true,
			reads: [ 'Imagery', 'Devices' ],
			prompt: `Panel: flair, surface. A surface this identity could be printed on, cast in or lit against, photographed and never drawn, chosen from what the identity is rather than from a list: ${ imagery } ${ motifs } A studio's identity is not a textile one, a paper one is not a glass one, and a software one need be neither. Each is a macro crop held so close that no object, place, activity or subject can be named in it, in the identity's own colours. Never a person, never colour swatches or palette tiles, letters, words, numbers, an Aa specimen, a logo or a wordmark, and no interface. ${ stacked(
				'tiles'
			) } The two are different materials, not one material twice.`,
		},
	];
	return panels.map( ( panel ) => ( { ...panel, prompt: `${ COMMON }\n\n${ panel.prompt }` } ) );
}
