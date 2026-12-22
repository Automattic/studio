import { shuffle } from './design-catalog';

export interface SectionComposition {
	name: string;
	brief: string;
}

const GENERAL_COMPOSITIONS: SectionComposition[] = [
	{
		name: 'edge index',
		brief:
			'Use a strong edge rail as the organizing anchor, with the main content attached to it in uneven groups rather than centered in the page.',
	},
	{
		name: 'oversized anchor',
		brief:
			'Make one content role dramatically dominant, then arrange secondary details as small satellites that depend on its scale.',
	},
	{
		name: 'unequal split',
		brief:
			'Divide the section into two intentionally unequal fields, making the smaller field feel compressed and the larger field feel expansive.',
	},
	{
		name: 'ledger sheet',
		brief:
			'Borrow only the clarity of a simple ledger: quiet separators, readable rows, and a strong reading order without making the content feel like a database record.',
	},
	{
		name: 'annotated artifact',
		brief:
			'Give one artifact-like content object the visual priority, then attach explanatory notes, labels, or supporting details around it.',
	},
	{
		name: 'stepped cascade',
		brief:
			'Arrange repeated items as a descending or ascending cascade, using offsets and changing density to make progress feel physical.',
	},
	{
		name: 'stratified bands',
		brief:
			'Separate content roles into horizontal strata with distinct density, so each band performs a different job in the scan.',
	},
	{
		name: 'central spine',
		brief:
			'Use a single internal spine as the organizing force, with content modules crossing, hugging, or interrupting it in varied ways.',
	},
	{
		name: 'modular mosaic',
		brief:
			'Build an irregular mosaic where repeated items do not share equal visual weight; at least one module should break the rhythm.',
	},
	{
		name: 'corner engine',
		brief:
			'Concentrate the decisive interaction or summary in one corner, letting the rest of the section create directional tension toward it.',
	},
	{
		name: 'open field',
		brief:
			'Let negative space do real compositional work, with a small amount of content placed deliberately instead of filling the available grid.',
	},
	{
		name: 'comparison runway',
		brief:
			'Create a long scanning path for comparison, where labels, details, and repeated entries line up across a clear axis.',
	},
	{
		name: 'nested clusters',
		brief:
			'Group related details into compact clusters, then make the distance and alignment between clusters carry the hierarchy.',
	},
	{
		name: 'document fragment',
		brief:
			'Borrow the light structure of a familiar document fragment: a clear header, a useful body, a few supporting notes, and a decisive footer action.',
	},
	{
		name: 'scale ladder',
		brief:
			'Use a visible ladder of scale from tiny metadata through medium explanation to one large structural statement.',
	},
	{
		name: 'offset panels',
		brief:
			'Compose the section from panels that intentionally misalign, overlap in reading order, or create a staggered visual cadence.',
	},
];

// The compositions made for one kind of section, drawn before the general ones.
const COMPOSITIONS_BY_KIND = {
	content: [],
	form: [
		{
			name: 'short form anchor',
			brief:
				'Let a compact form anchor the section, with only a small amount of supporting context around the controls.',
		},
		{
			name: 'contact with context',
			brief:
				'Pair a short input path with practical contact context such as email, hours, location, response time, or a direct alternative.',
		},
	],
	interactive: [
		{
			name: 'control surface',
			brief:
				'Treat controls, toggles, or navigation affordances as the organizing surface, with content changing around their placement.',
		},
		{
			name: 'progressive reveal',
			brief:
				'Make the composition imply layered disclosure: one active surface, one preview surface, and one supporting context area.',
		},
	],
	calculator: [
		{
			name: 'calculation workspace',
			brief:
				'Compose inputs, assumptions, and output as a workspace where the result has a different visual weight than the setup.',
		},
	],
	commerce: [
		{
			name: 'selection shelf',
			brief:
				'Make the section feel like a selection surface where repeated purchase choices, constraints, and decisive actions are easy to compare.',
		},
	],
	embed: [
		{
			name: 'embedded focal object',
			brief:
				'Treat the embedded object as the anchor, with surrounding context arranged to frame, explain, or route from that object.',
		},
	],
	footer: [
		{
			name: 'chrome band',
			brief:
				'Compress the section into a purposeful band where alignment, grouping, and density do more work than vertical space.',
		},
	],
} satisfies Record< string, SectionComposition[] >;

export type SectionKind = keyof typeof COMPOSITIONS_BY_KIND;
export const SECTION_KINDS = Object.keys( COMPOSITIONS_BY_KIND ) as SectionKind[];

export const COMPOSITION_RULES =
	'Make each composition obvious at a glance: someone looking at the page zoomed out should be able to point to it. It arranges the content listed for the section; do not add fields, metadata, steps, filters, or workflow concepts to satisfy it. The plain sections stay quiet and simple, so the composed ones stand out.';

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
