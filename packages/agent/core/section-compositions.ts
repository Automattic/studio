import { shuffle } from './design-catalog';

export interface SectionComposition {
	name: string;
	brief: string;
}

const GENERAL_COMPOSITIONS: SectionComposition[] = [
	{
		name: 'edge index',
		brief:
			'The heading stands alone in a narrow column on the left, about a quarter of the width, level with the first row. The items run beside it as rows across the other three quarters, with a thin rule between them, and nothing sits under the heading.',
	},
	{
		name: 'oversized anchor',
		brief:
			'One thing from the content, such as a price, a time, a number, or a short phrase, is set at the display size or larger and takes at least half the width. Everything else is body text in one narrow column beside it.',
	},
	{
		name: 'unequal split',
		brief:
			'Two panels share the same top and bottom edges, one about 70% of the width and the other 30%. The wide one holds the main item with a large photograph or heading; the narrow one has another palette color behind it and holds the rest in small text.',
	},
	{
		name: 'ledger sheet',
		brief:
			"A full-width list without photographs, a thin rule between its rows. In each row the item's name is on the left at the card heading size, its description is in the middle, and its shortest fact, such as a price or a time, is at the right edge, on the same three columns all the way down.",
	},
	{
		name: 'annotated artifact',
		brief:
			'One tall photograph stands in the middle, about half the width. The details are short notes on both sides of it, at different heights, each joined to the photograph by a thin horizontal line.',
	},
	{
		name: 'stepped cascade',
		brief:
			'The items form a staircase: each one starts further right and lower than the one before, by about a third of its own size, so their top left corners draw a diagonal across the whole section.',
	},
	{
		name: 'stratified bands',
		brief:
			'Three full-width strips of clearly different heights touch each other: a thin one with the heading, a tall one that is only a photograph, and a medium one with the details side by side.',
	},
	{
		name: 'central spine',
		brief:
			'A vertical line runs down the middle of the section from top to bottom. The items take turns on either side of it, each one lower than the last, with the space across the line left empty.',
	},
	{
		name: 'modular mosaic',
		brief:
			'Tiles fill one rectangle without gaps, and one tile is twice as wide and twice as tall as the others. Photographs fill their tiles to the edges, and text tiles have a palette color behind them.',
	},
	{
		name: 'corner engine',
		brief:
			'One photograph or one field of color fills the whole section. A single solid panel sits in its bottom right corner, about a third of the width, and holds all the text and the link.',
	},
	{
		name: 'open field',
		brief:
			'One sentence from the content, at the statement size, sits low on the left of a tall, single-color field, with its details in small text right under it. The upper half and the right half of the field stay empty.',
	},
	{
		name: 'comparison runway',
		brief:
			'The items stand side by side as the columns of one full-width table, each with its name at the top. The facts they share are the rows, so the same fact lines up across every item.',
	},
	{
		name: 'nested clusters',
		brief:
			'The content is two or three tight groups set far apart. The first is large, at the top left; the others are small, at the bottom right. Lines inside a group nearly touch, and at least a quarter of the width is empty between groups.',
	},
	{
		name: 'document fragment',
		brief:
			'One sheet of paper, like a menu card or a ticket, stands in the middle of a contrasting ground, about half the width. On it are the heading, a rule, the content as short centered lines, another rule, and the link.',
	},
	{
		name: 'scale ladder',
		brief:
			'The items are lines of text that shrink down the section on one left edge: the first at the display size across the full width, the second about half as large, and the rest at body size.',
	},
	{
		name: 'offset panels',
		brief:
			"A solid panel of text overlaps a large photograph: it covers about a fifth of the photograph's width and hangs below its bottom edge, so the two never share an edge.",
	},
];

// The compositions made for one kind of section, drawn before the general ones.
const COMPOSITIONS_BY_KIND = {
	content: [],
	form: [
		{
			name: 'short form anchor',
			brief:
				'The form is one narrow panel, no wider than 480px, in the middle of a contrasting ground, with its heading inside. One line of context sits under the button, and nothing stands beside the panel.',
		},
		{
			name: 'contact with context',
			brief:
				'The form takes about 60% of the width on the left. On the right, the phone number or email is at the statement size, with the hours and the address in small text under it.',
		},
	],
	interactive: [
		{
			name: 'control surface',
			brief:
				'The tabs or toggles are one full-width row of labels at the section heading size. They touch a single panel below them that fills the width and changes with the choice, and the section holds nothing else.',
		},
		{
			name: 'progressive reveal',
			brief:
				'One item is open and takes about two thirds of the width, with its photograph and full text. The others stand beside it as narrow closed strips that show only their names.',
		},
	],
	calculator: [
		{
			name: 'calculation workspace',
			brief:
				'The inputs are stacked in a narrow column on the left. The result fills the other two thirds on a palette color, its number at the display size and the assumptions in small text under it.',
		},
	],
	commerce: [
		{
			name: 'selection shelf',
			brief:
				'The products stand in one row on a single full-width line, like objects on a shelf, without cards around them. Their names, prices, and buttons line up in columns under the line.',
		},
	],
	embed: [
		{
			name: 'embedded focal object',
			brief:
				'The map or video fills the section from edge to edge. One small solid panel lies over a corner of it with the heading, the address or caption, and the link.',
		},
	],
	footer: [
		{
			name: 'chrome band',
			brief:
				'One low row, about 120px tall: the name on the left, the contact details in the middle, and the links on the right, all on the same baseline.',
		},
	],
} satisfies Record< string, SectionComposition[] >;

export type SectionKind = keyof typeof COMPOSITIONS_BY_KIND;
export const SECTION_KINDS = Object.keys( COMPOSITIONS_BY_KIND ) as SectionKind[];

export const COMPOSITION_RULES =
	'Make each composition obvious at a glance: someone looking at the page zoomed out should be able to point to it. It arranges the content listed for the section; do not add fields, metadata, steps, filters, or workflow concepts to satisfy it. On a phone, stack it in reading order and keep its differences in size. The plain sections stay quiet and simple, so the composed ones stand out.';

const MAX_COMPOSED_SECTIONS = 3;

// The compositions of one page's sections, by position. Every other section gets one, up to three,
// and the ones between stay plain; the footer always gets its own.
export function drawPageCompositions(
	kinds: SectionKind[],
	drawn: Set< string >,
	random: () => number = Math.random
): ( SectionComposition | undefined )[] {
	const body = kinds.flatMap( ( kind, index ) => ( kind === 'footer' ? [] : [ index ] ) );
	const start = body.length > 1 ? Math.floor( random() * 2 ) : 0;
	const composed = body
		.filter( ( _, position ) => position % 2 === start )
		.slice( 0, MAX_COMPOSED_SECTIONS );
	const draw = ( compositions: SectionComposition[] ) => {
		const [ next ] = shuffle(
			compositions.filter( ( { name } ) => ! drawn.has( name ) ),
			random
		);
		if ( next ) drawn.add( next.name );
		return next;
	};
	return kinds.map( ( kind, index ) => {
		if ( kind === 'footer' ) return COMPOSITIONS_BY_KIND.footer[ 0 ];
		if ( ! composed.includes( index ) ) return undefined;
		return (
			draw( COMPOSITIONS_BY_KIND[ kind ] ) ??
			draw( GENERAL_COMPOSITIONS ) ??
			shuffle( GENERAL_COMPOSITIONS, random )[ 0 ]
		);
	} );
}
