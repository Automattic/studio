/**
 * The prompts a section is painted with, one copy each: the painter's for a section painted whole,
 * as a designer draws it, before it is built from its painting.
 */

const BAND_COLOUR = '#ff00ff';
/** The band is cut away by its colour, so a painter is told to leave it pure, straight-edged and empty. */
const BAND_FLAT = `The band below the section stays flat pure magenta ${ BAND_COLOUR.toUpperCase() } from edge to edge, its top edge a straight horizontal line, with nothing painted into it.`;

/** Words a section's direction quotes that are not set as it quotes them (`quotesAgainst`). */
type QuotedWords = { foreign: readonly string[]; unset: readonly string[] };

/**
 * What a painter and a layout are told, under the words they set, of words the section's direction
 * quotes that are not set as it quotes them: words of those set within the rest (a piece the
 * direction names that was never cut, its words set as written), which a quote only places and
 * never sets again; and words that are none of them (the director's own, or ones a correction has
 * since changed), which are never set. Nothing when it quotes only what is set as quoted.
 */
function quotedWordsLine( quotes: QuotedWords | undefined ): string {
	if ( quotes === undefined ) return '';
	const list = ( runs: readonly string[] ) =>
		runs.map( ( run ) => JSON.stringify( run ) ).join( ', ' );
	const one = quotes.foreign.length === 1;
	return [
		quotes.unset.length
			? `The direction quotes ${ list(
					quotes.unset
			  ) } as words set apart, but they are set within the words above: set each of those once, as given, and read a quote in the direction only as where its words sit, never as another copy of them.`
			: '',
		quotes.foreign.length
			? `The direction quotes ${ list( quotes.foreign ) }, which ${
					one ? 'is' : 'are'
			  } not among the words above: set none of ${ one ? 'it' : 'them' }, and no other words in ${
					one ? 'its' : 'their'
			  } place.`
			: '',
	]
		.filter( Boolean )
		.join( ' ' );
}

/**
 * Told the painter of a section painted whole again because its first painting left no clear foot
 * of magenta to cut it at: the band below the section is left untouched, flat to the bottom edge,
 * as every painter of a section is told it is (`BAND_FLAT`).
 */
const BAND_LEFT_UNTOUCHED = `This section was painted once already, and that painting could not be cut from its canvas: the band below the section was not left flat magenta to the bottom edge. This time leave the band below the section untouched. End the section at its natural height along a straight line, then fill everything from there to the bottom edge, across the full width, with the band. ${ BAND_FLAT } It is #FF00FF exactly (red 255, green 0, blue 255): no picture, ground, texture, shadow, gradient, curve, wave or line runs down into it, and it is never tinted, softened or lightened.`;

/**
 * The painter's prompt for a section of a page painted whole, as a designer would draw it, before
 * it is built as painted: its direction and what its picture shows, its words to set once (as the
 * pieces its idea placed them in, where it did, and never again where its direction quotes them),
 * the brand board beside it, and a canvas taller than it needs, its foot filled with magenta to be
 * cut away. Painted again because its first painting left no foot to cut it at (`again`), it is
 * told to leave the band below the section untouched.
 */
export function sectionWholePrompt( input: {
	index: string;
	scene: string;
	photograph: string | null;
	ground: string;
	words: string;
	placed: boolean;
	quotes?: QuotedWords | undefined;
	width: number;
	height: number;
	designMd: string;
	hero?: string | undefined;
	again?: boolean | undefined;
} ): string {
	const quoted = quotedWordsLine( input.quotes );
	return `Purpose: ${
		input.index
	} of a website page, one section painted as a screenshot at native page width. Only this section is on the canvas.

The first attached image is the brand board: the identity's colours, type, devices, imagery and craft, which this section is designed in. It is a specification, never a layout and never content: no picture, panel or swatch on it is copied onto the canvas.${
		input.hero ? ` The second is the page's approved opening. ${ input.hero }` : ''
	}

Approved creative direction, verbatim:
${ input.scene }${
		input.photograph
			? `

What its picture shows, as its director planned it, verbatim:
${ input.photograph }
Paint that picture as planned, its subject, framing, light and treatment: a person or a face it does not name is never added.`
			: ''
	}

Section ground: ${
		input.ground
	}. This is the section's own background, including its top and bottom padding.

Create one complete website section as a screenshot at native page width. Interpret the approved creative direction as a strong, coherent visual design with clear hierarchy, readable typography, intentional spacing and convincing website composition: where it names a drawing, a pattern, a map, a texture or an object, paint it, with the craft the brand board shows. The hero is outside this canvas: do not repaint it or add navigation. It is not the end of the page: no footer unless the direction is the footer, no closing bar, nothing from any other section.

Keep readable text clean and sharply rendered, set in the brand's typefaces; texture may live in artwork, never in letterforms. Words never cross a person's face or body. Set the supplied copy exactly once as live type, and add no copy, labels or navigation of your own. Where the direction describes no picture, paint none.

Supplied section copy: each quoted string is set exactly once, verbatim, ${
		input.placed
			? 'as the piece its role names (a callout where it points, a caption under its picture, a figure set large), '
			: ''
	}and no other words appear:
${ input.words }${ quoted ? `\n${ quoted }` : '' }

The canvas is ${ input.width }x${
		input.height
	}px, deliberately taller than the section needs. Paint the section at its natural height from the top edge, with its bottom padding, and stop. From that point to the bottom edge the rest of the canvas is a band, a flat rectangle spanning the full width, which is cut off afterwards. ${ BAND_FLAT } Magenta appears nowhere in the section itself. Do not add pictures, enlarge type or stretch spacing to fill the extra height.${
		input.again ? `\n\n${ BAND_LEFT_UNTOUCHED }` : ''
	}

Design document, the brand's contract the board was painted from; hold every value it states:
${ input.designMd }`;
}
