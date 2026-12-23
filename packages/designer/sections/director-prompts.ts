import { designGrid, type BrandTokens as DesignTokens } from '../tokens';

/**
 * One section, directed in one call: it has an identity, a request, its words as the person's
 * agent wrote them, and whatever the caller can say about where it will sit, and the director
 * decides how it looks.
 */

/** What the caller asked for, and what they could say about where it goes. */
export type SectionRequest = {
	/** The request in the caller's words: "a pricing section with three tiers". */
	ask: string;
	/** The sections above it, in order, below the opening. */
	above: readonly DirectedSection[];
	/** What the page as a whole is for, when the caller knows. */
	pagePurpose?: string;
	/**
	 * The section's words, as the person's agent wrote them (a page's from its approved copy deck):
	 * set exactly as given, and none added. The director's copy is replaced by them.
	 */
	words: SectionWords;
	/** Its items are the site's own posts, listed live. */
	posts?: LivePosts | undefined;
};

/** The site's posts of a type, newest first, and how many of them a section lists. */
export type LivePosts = { type: string; count: number };

/**
 * The shape the director answers in, appended to its instructions.
 *
 * Nothing injects a schema into these calls: a planner that is not told the field names writes
 * prose, the recovery finds no JSON, and the run fails having paid for the answer.
 */
const SECTION_JSON_SHAPE = `{
  "role": "pricing",
  "copy": {
    "headline": "One line, the section's own",
    "body": ["Each string is one paragraph."],
    "items": [{ "title": "An item's name", "text": "What it is." }],
    "actions": ["Button or link text"]
  },
  "goal": "What the visitor learns or does here, and what it must not repeat.",
  "ground": "Paper #F6F1E7",
  "beat": "Its pace: loud, quiet, a moment, a rest.",
  "photograph": "The subject, framing, light and treatment, or null when the section is type on ground.",
  "carries": "What carries the section and at what scale.",
  "treatmentLevel": 2,
  "scene": "What a viewer sees: hierarchy, dominant device, spatial structure, type behaviour, use of ground.",
  "edgePadding": { "top": true, "bottom": true },
  "height": "standard",
  "assumptions": ["Anything invented because the request did not say it."]
}`;

/** The one answer a single section needs: what it says, and what it looks like. */
export type SectionWords = {
	headline: string;
	body: string[];
	items: Array< { title: string; text: string } >;
	actions: string[];
};

export type DirectedSection = {
	role: string;
	copy: SectionWords;
	goal: string;
	ground: string;
	beat: string;
	photograph: string | null;
	carries: string;
	treatmentLevel: 1 | 2 | 3;
	scene: string;
	edgePadding: { top: boolean; bottom: boolean };
	height: 'compact' | 'standard' | 'tall';
	assumptions: string[];
};

/** The words a section is to set, as its director is told them: exactly these, and no others. */
function wordsToSet( words: SectionWords ): string {
	return `Its words are approved by the client and are set exactly as written here, every one of them, with nothing added, reworded, left out or translated; return them as the copy unchanged. Your direction names only these words where it names any: never another heading, line or button label, and never leaves out one of them, a heading included. How they are set (large, small, where, in what order on the page) is yours:\n${ JSON.stringify(
		words,
		null,
		1
	) }`;
}

export const SECTION_DIRECTOR_INSTRUCTIONS = `You are the creative director of a world-class design agency, designing one section of a website.

You are given an identity: its brand board, its design document, and its tokens. You are given a request in the client's words, the section's words, and whatever is known about where the section will sit. Decide what the section looks like.

The identity is the contract. Every colour you name is from its palette, every type role from its scale, every spacing value from its tokens. You are not designing a new identity and you are not free to extend it: where the document states a value, it holds.

The section is designed to be lifted into a page that already exists. It must read as belonging to that identity rather than as a demonstration of it: no explanatory captions about the brand, no labels naming the section's own role, nothing that only makes sense in isolation.

Give the section one visual premise and let it carry the section. Identify the obvious treatment for this kind of content, then push past it unless the obvious one is genuinely right for this identity. A section that could belong to any brand has failed, and so has one that shouts louder than the identity does.

Say what a viewer would actually see: the hierarchy, the dominant image or graphic device, the spatial structure, how the type behaves, how the ground is used. Concrete enough that another designer could paint it.

Set treatmentLevel to the ambition the scene carries: 1 is a focal point with the creative ambition of a hero, 2 is high design ambition, 3 is restrained expression that does not compete for attention. It names ambition only, never care or quality.

Return only JSON with this shape. No prose before or after it, no Markdown fence. Example values demonstrate field types, not a preset:
${ SECTION_JSON_SHAPE }`;

const INSIDE_A_PAGE =
	"This section sits inside a page, not at its top. It carries no navigation and no site chrome, it does not restate the page's opening premise, and it does not read as an opening.";

const livePosts = ( { count }: LivePosts ) =>
	`Its items are the site's newest posts: the page lists ${ count } of them and keeps itself up to date, and the ones given are the first. Design one row or card that every post repeats, whatever its title's length: none is larger, singled out or numbered, and nothing on it is true of one post only.`;

/** What the sections above already do, so the page moves down it rather than repeats. */
function describePlace( { above, words, posts }: SectionRequest ): string {
	const planned = above.length
		? `The page so far, below its opening, top to bottom:\n${ above
				.map(
					( { role, ground, carries, photograph } ) =>
						`- ${ role }: on ${ ground } Carried by: ${ carries } Picture: ${
							photograph ?? 'none'
						}`
				)
				.join( '\n' ) }`
		: 'It comes immediately below the opening.';
	return `${ INSIDE_A_PAGE }\n${ planned }\nContinue the section above it rather than restarting. Never take a ground, a device, a composition or a picture's subject and effect that the opening or the section above uses, so the page moves rather than repeats: the identity holds the sections together, not one motif shown again in each.\n\n${ wordsToSet(
		words
	) }${ posts ? `\n\n${ livePosts( posts ) }` : '' }`;
}

/** The prompt for one section: the request, its place, and the identity it belongs to. */
export function sectionDirectorPrompt(
	request: SectionRequest,
	identity: string,
	brief?: string
): string {
	const purpose =
		request.pagePurpose === undefined
			? ''
			: `\nThe page this section belongs to is for: ${ request.pagePurpose }`;
	const context = brief ? `\nThe business, in its own words: ${ brief }` : '';
	return `The client asks for: ${ request.ask }\n\n${ describePlace(
		request
	) }${ purpose }${ context }\n\nIdentity: ${ identity }`;
}

function describeDevelopmentIdentity( tokens: DesignTokens ): string {
	return JSON.stringify( {
		canvasWidth: tokens.spacing.canvasWidth,
		units: 'native page pixels, independent of the reference image height',
		palette: {
			colours: tokens.color.palette.map( ( { name, hex } ) => ( { name, hex } ) ),
			defaultGround: tokens.color.background,
			defaultInk: tokens.color.foreground,
			primary: tokens.color.primary,
			primaryForeground: tokens.color.primaryForeground,
		},
		colourScope:
			'All palette colours are available for coherent section grounds and accents. Defaults describe the opening identity, not a required ground or ink for every section. Pair each ground with readable ink.',
		typography: tokens.typography,
		// A variable face's width is a token like its weight: one value for the page, not a contrast to play between sections, whatever the prose invites.
		typeWidth:
			tokens.typography.fontFamilies.display.stretch === undefined
				? 'The faces are set at their normal width in every section; no condensed or expanded settings.'
				: `The display face is set at ${ tokens.typography.fontFamilies.display.stretch }% width in every section and at no other width.`,
		spacing: tokens.spacing,
		grid: designGrid( tokens ),
		shape: tokens.shape,
		controls: { button: tokens.chrome.button, link: tokens.chrome.link, rule: tokens.chrome.rule },
		// The identity's devices and icon style, so a director knows what exists to be placed; the painters see them on the brand card.
		devices:
			tokens.devices === undefined || tokens.devices.length === 0
				? tokens.motifs
				: {
						language: tokens.motifs,
						named: tokens.devices,
						use: 'Call a device by its name in the direction; the painter has each one drawn on the flair panel.',
				  },
		...( tokens.icons === undefined
			? {}
			: {
					icons: {
						...tokens.icons,
						use: "Only where a section places them, at the inline, item or feature size; drawn for the section's own subjects in this style.",
					},
			  } ),
	} );
}

const PAGE_IDENTITY_GUIDANCE = `Preserve the site's shared design language: its approved typography, palette, spacing, controls, shapes and overall visual character. Explicit client requirements in the brief, feedback and design.md remain binding within their stated scope.

The hero reference describes one composition. Its subjects, imagery medium, presence or absence of pictures and arrangement are not site-wide requirements unless the client explicitly made them so. Choose imagery and composition for the current content; art-direct new imagery to belong to the same site through colour, tone, light and graphic treatment. Neither require nor forbid a medium merely because the hero uses or omits it. Creative-license levels change expressive ambition, never the shared tokens or client requirements.`;

/** Shared identity excludes the hero's local composition instructions. */
export function describePageIdentity( tokens: DesignTokens ): string {
	return `${ PAGE_IDENTITY_GUIDANCE }\n\nShared design tokens and client design.md:\n${ describeDevelopmentIdentity(
		tokens
	) }`;
}
