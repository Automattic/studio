/**
 * The prompts a page is written with (docs/V2-WRITTEN-PAGES.md): each part's pictures painted again
 * without its words, the page's shared stylesheet, each part written from its painting, and each
 * part looked at again in its own renders. Each prompt is this one copy.
 */
import type { LivePosts } from '../sections';

/** Who writes the page. */
export const WRITER_INSTRUCTIONS = `You are a senior front-end developer who turns a website design into production HTML and CSS by eye. You write clean, semantic, responsive code the way a good studio hand-builds a marketing site: real elements for real things (header and nav, headings, lists, figure and blockquote, buttons and links), CSS grid and flexbox, fluid type and spacing with clamp(), and layouts designed at every width, not shrunk.`;

/** A part's painting painted again as its pictures alone: what every picture of the page is cut from. */
export const PLATE_PROMPT =
	'This is one section of a website design, painted. Paint exactly the same picture again with every piece of website furniture removed: all words, letters and numbers, the logo, buttons, navigation links, and card or panel boxes with their borders and fills. Where any of them was, continue what is behind it (the photograph, the illustration, or the plain ground colour) seamlessly, as if it had never been there. Keep every photograph, illustration, drawn object, ornament and line exactly where it is, at the same size, framing, colour and light. Change nothing else.';

/** What a painting's width stands for. */
export const scaleNote = ( canvas: number, desktop: number ) =>
	`Each painting is ${ canvas }px wide and stands for a desktop browser about ${ desktop }px wide: at a ${ desktop }px viewport the build should look like the painting scaled to ${ desktop } wide, every box, picture, gap and position in proportion. Text sizes are the brand's own: the painter draws small text larger than the brand sets it, so a size is never measured from a painting.`;

/** The page's shared stylesheet, from every part's painting together. */
export const sharedStylesPrompt = ( input: {
	scale: string;
	tokens: string;
	faces: string;
	designMd: string;
} ) => `These are the painted sections of one website page, top to bottom. ${ input.scale }

Write the page's shared stylesheet, which every section will be built on, so the page is consistent: one content container, one type scale, one set of buttons and links. Read the weights, spacing and colours off the paintings; DESIGN.md below holds the brand's tokens.

The page already has these custom properties, set from the brand's tokens: use them, never write their values out, and never write a colour that is not one of them (a tint or shade is color-mix() of them):
${ input.tokens }

The brand's faces are loaded; set type only in these families, as written:
${ input.faces }

It must define:
- further :root custom properties for the spacing scale, fluid with clamp() from a 360px phone to a 1440px desktop. The text sizes (--text-*) and --section-pad are among the properties the page already has.
- .container: the one content column every section uses: width: min(100% - 2 * var(--gutter), var(--container)); margin-inline: auto; with --gutter fluid (about 20px on a phone to about 64px on a desktop) and --container the painted content width at desktop.
- .section-pad: the vertical padding of a section, var(--section-pad).
- type roles as classes: .display, .h1, .h2, .h3, .lead, .body, .small, .eyebrow, .price, each at its --text-* size (an eyebrow is small, a price a heading's), with the weights and line heights the paintings show; .btn is set at --text-button and navigation links at --text-nav.
- .btn (with .btn--dark and .btn--light for the two kinds of ground), .link (an underlined text link), .card (the painted card: fill, border, radius).
- ground classes for the section grounds that appear, each setting background and text colour.
Keep it to shared rules only; nothing specific to one section.

Answer with a single \`\`\`css block and nothing else.

DESIGN.md:
${ input.designMd }`;

const livePosts = ( { type, count }: LivePosts ) => `
Its items are the site's newest posts. WordPress lists ${ count } of them live, from the markup of the first, so every item has the same markup and classes, only its fields differ from one to the next, and the layout holds for any number of posts and a title of any length. Write the list in exactly this structure, with your classes on its elements:
<div data-posts="${ type }:${ count }"><ul><li><article>
<h3 data-post="title"><a href="#">Its title</a></h3>
<div data-post="date"><time>January 31, 2027</time></div>
<div data-post="excerpt"><p>Its excerpt</p></div>
<figure data-post="image"><img src="assets/<file>" alt=""></figure>
</article></li></ul></div>
Of the fields, use the ones the painting shows, in any order and nesting inside the article. The <li> carries no class: lay the rows out on the <ul>, and style what is inside each <li>. The title's link is the only link; where the whole row is one, stretch it over the row with ::after.
`;

/** One part written from its painting, on the page's shared stylesheet. */
export const sectionBrief = ( input: {
	part: string;
	name: string;
	width: number;
	height: number;
	scale: string;
	opening: boolean;
	footer: boolean;
	words: string;
	posts?: LivePosts | undefined;
	pageCss: string;
	tokens: string;
	faces: string;
} ) => `Image 1 is a painted design of one section of a website page ("${ input.name }"), ${
	input.width
}x${ input.height }px. ${ input.scale }

Image 2 is the same picture painted again with the words, buttons, logo, navigation and card boxes removed: the pictures alone. Use it as the source of every photograph and illustration. You cannot draw pictures; you can only use crops of Image 2 (or, for a mark that only exists in the design such as a logo, a crop of Image 1). Give crop boxes in the pixels of Images 1 and 2 (both ${
	input.width
}x${
	input.height
}); they are cut at twice that size, so size them in CSS by layout, never by their pixel size.

The page has a shared stylesheet, page.css, below, on the brand's custom properties. Build on it: put the section's content in .container, use .section-pad, the type classes, .btn, .link, .card and the ground classes, and its custom properties. Do not redefine them; your CSS adds only this section's layout and what is unique to it. Colours only as the brand's custom properties (or color-mix() of them); type only in the brand's families.

Every font-size is one of the --text-* properties, chosen by what the text is (a card's title is --text-h4, a navigation link is --text-nav in the header and the footer alike), however large it was painted. Only ${
	input.opening
		? "the opening's headline is"
		: "a word or figure painted as the section's picture is"
} sized as painted.

The words are below and must all be used exactly, as live text: never as a picture. Set each word the painting shows that the list does not as it is painted, as live text too.

Read Image 1 as a designer's intent, not a pixel specification: it was painted by an image model, which draws unevenly. Things of one kind (the navigation's links, cards in a row, buttons, list items, prices, days in a timetable) are set alike, in one size, weight and style, even where the painting drew one larger, smaller, bolder or underlined; and a slip of its brush (a stray mark, a letter doubled or smudged, a line that stops short) is never copied. Every section of the page shares one left and one right edge, the .container's: content the painting starts or ends within about 120px of them sits exactly on them, however far off it was painted.

How the section must behave:
- Desktop (about 1100-1440px): a faithful build of Image 1. At 1920px the container stays capped and the ground or photo still fills the full width.
- Tablet (about 600-1000px) and phone (360-600px): designed, not squeezed. Re-lay the parts the way a good designer would for that width: stack or re-flow columns, keep a photograph meaningful (crop it with object-fit/object-position to keep its subject, or move it above or below the words), keep cards in reading order, keep prices and headings as headings.
- No section is taller than its content needs. Never give a section a min-height in vh/svh/dvh. ${
	input.opening
		? 'The opening especially: on a desktop it is about as tall as the painting is in proportion; on tablet and phone it is the header, the words and the button with comfortable space, plus at most a short band of the photograph (a phone opening is roughly 480-620px tall in all, never a full screen of empty photograph).'
		: 'A picture beside or behind words keeps a sensible height on phones (roughly 240-420px), not its full desktop height.'
}
${
	input.opening
		? '- This section holds the site header: the logo stays visible at every width, and below about 800px the navigation collapses into a menu button that opens a panel of the links. The page carries no scripts: build the menu with <details> and <summary> (the summary is the button, styled as one, with an accessible name), never a script.\n'
		: ''
}- No scripts, no inline style attributes, no srcset: one image file per picture.
- Fluid between widths with clamp(); no jumps.
- Decorative lines, rules and simple ornaments are drawn in CSS or inline SVG so they stay crisp and stretch with the layout; never crop them as pictures. One made of more than about twenty shapes (a grid of pixels, a halftone, a weave) is a picture: crop it, never write it out shape by shape.
- A picture that sits behind words (an opening photo, a full-bleed scene) is one crop used as a background layer with object-fit: cover, never cut into pieces.
- A picture that sits on a flat ground (an illustration, a drawing) must show no box: the ground directly behind it must be the crop's edge colour (you will be told it after the first render), or the crop must fade into the ground.

Answer in exactly this form, with nothing after the last block:
1. A few lines on how you read the section and how it re-flows on tablet and phone.
2. \`\`\`json
{"crops": [{"file": "${
	input.part
}-<name>.jpg", "from": "plate" | "painting", "x": 0, "y": 0, "width": 0, "height": 0}]}
\`\`\`
(every picture file your HTML uses, as assets/<file>; .png for a crop that needs crisp edges like a logo)
3. \`\`\`html
<section class="s-${ input.part } ..."> ... </section>
\`\`\`
4. \`\`\`css
/* only this section's rules, every one scoped under .s-${ input.part } */
\`\`\`
${
	input.opening
		? ''
		: input.footer
		? 'This section is the site footer; write it as a <footer> inside the section.'
		: 'Do not include a site header or footer; just this section.'
}

Words for this section:
${ input.words }
${ input.posts ? livePosts( input.posts ) : '' }
The brand's custom properties:
${ input.tokens }

The brand's faces:
${ input.faces }

page.css:
\`\`\`css
${ input.pageCss }
\`\`\``;

/** A part's renders, given back to it to look at as a designer would. */
export const reviewPrompt = ( input: { measured: string } ) => `Measured:
${ input.measured }

Compare your desktop render with the target closely: list every difference in layout, position, spacing, typeface, colour, picture crop and missing or extra element. Text smaller than the target's is right where it is set in the page's --text-* sizes. Then check that things of one kind (links, cards, buttons, items) are set alike, whatever the painting's unevenness. Then judge the other widths as a designer would: anything broken, cramped, misordered, oversized, too tall for its content, overflowing, or a picture showing a box against its ground. Then return the complete corrected section in the same four-part form (notes, json crops, html, css). Keep what is right; fix what is not.`;
