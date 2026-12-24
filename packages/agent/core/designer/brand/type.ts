import type { BrandTokens } from '../tokens';

type Typography = BrandTokens[ 'typography' ];

/** The face headings of a level are set in: the display face, down to where its companion takes over. */
export const headingFace = ( { fontFamilies, headingFrom }: Typography, level: number ) =>
	fontFamilies.heading && headingFrom && level >= headingFrom
		? fontFamilies.heading
		: fontFamilies.display;

/** The brand's typefaces in a sentence. */
export function typefaces( typography: Typography ): string {
	const { display, body, heading } = typography.fontFamilies;
	const steps =
		heading && ( heading.family !== display.family || heading.weight !== display.weight );
	const from = steps && typography.headingFrom;
	return [
		`${ display.family } ${ display.weight } for ${
			from
				? from === 1
					? 'the display line alone'
					: `the display line and headings to h${ from - 1 }`
				: 'the display line and headings'
		}`,
		...( from
			? [ `${ heading.family } ${ heading.weight } for headings from h${ from } down` ]
			: [] ),
		`${ body.family } ${ body.weight } for reading copy`,
	].join( '; ' );
}

export const casing = ( value: string ) =>
	( { lower: 'all lowercase', upper: 'ALL CAPS', title: 'Title Case' } )[ value ] ??
	'Sentence case';

/** What an element's own chrome says of its face: `display` or `body`. */
export const chromeFace = ( { fontFamilies }: Typography, face: string ) =>
	face === 'display' ? fontFamilies.display : fontFamilies.body;
