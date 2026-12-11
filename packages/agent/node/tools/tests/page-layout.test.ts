import { existsSync } from 'fs';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	pageBlankButtons,
	pageBreakage,
	pageEscapedText,
	pageGlobalStyleOverrides,
	pageHeadingCase,
	pageContrast,
	pageHeaderWraps,
	pageLargeText,
	pageLayout,
	pageSqueezedText,
	pageSticky,
	pageTextFit,
	pageWideText,
} from '@studio/agent/node/tools/page-layout';

type Browser = Awaited< ReturnType< typeof chromium.launch > >;
type Page = Awaited< ReturnType< Browser[ 'newPage' ] > >;

// A real browser lays the page out, wherever Playwright's Chromium is installed.
describe.runIf( existsSync( chromium.executablePath() ) )( 'the page layout', () => {
	let browser: Browser;
	beforeAll( async () => {
		browser = await chromium.launch();
	} );
	afterAll( () => browser.close() );

	const open = async < T >( body: string, read: ( page: Page ) => Promise< T > ) => {
		const page = await browser.newPage( { viewport: { width: 1000, height: 800 } } );
		await page.setContent( `<style>body,h1,p{margin:0}</style><body>${ body }</body>` );
		try {
			return await read( page );
		} finally {
			await page.close();
		}
	};
	const textFitOf = async ( body: string ) => {
		const { edges, breaks } = await open( body, pageTextFit );
		return [ ...edges, ...breaks ];
	};

	const layoutOf = ( body: string ) => open( body, pageLayout );

	it( "states where each region and main's blocks render, past a wrapper", async () => {
		expect(
			await layoutOf( `<div class="wp-site-blocks">
				<header class="wp-block-template-part"><div class="wp-block-group" style="display:flex;justify-content:space-between;align-items:flex-start"><p class="wp-block-site-title" style="height:80px;width:200px;margin:0"></p><nav class="wp-block-navigation" style="height:40px;width:300px"></nav></div></header>
				<main class="wp-block-group is-layout-flow"><div class="wp-block-group">
					<section id="hero" class="wp-block-cover poster has-base-color" style="height:600px"><div class="wp-block-cover__inner-container"><h1 style="height:60px"></h1><p style="height:40px"></p></div></section>
					<section class="wp-block-group wp-container-core-group-is-layout-1" style="height:300px;width:500px;margin-left:250px"></section>
					<section style="display:none;height:50px"></section>
				</div></main>
				<footer style="height:100px"></footer>
			</div>` )
		).toEqual( [
			'header.wp-block-template-part: y 0–80 (80px tall), x 0–1000',
			'  p.wp-block-site-title: y 0–80 (80px tall), x 0–200',
			'  nav.wp-block-navigation: y 0–40 (40px tall), x 700–1000',
			'main.wp-block-group: y 80–980 (900px tall), x 0–1000',
			'  section#hero.wp-block-cover.poster: y 80–680 (600px tall), x 0–1000',
			'  section.wp-block-group: y 680–980 (300px tall), x 250–750',
			'footer: y 980–1080 (100px tall), x 0–1000',
		] );
	} );

	// The shapes of eval18's footers, asked to center everything: a site title
	// aligned as a block, not as text; centered text in a column the layout
	// leaves on the left; an icon and its text centered as one row.
	it.each( [
		{
			name: 'text centered in its group, and a title that is not',
			block: `<p style="text-align:center">Gentle care</p><p style="text-align:center">Visit <a href="/">us</a></p><p>Brightside</p>`,
			text: 'text 1 left, 2 centered ("Brightside" Npx left)',
		},
		{
			name: 'centered text in a column the flex layout leaves at the start',
			block: `<div style="display:flex;flex-direction:column;align-items:flex-start;text-align:center"><div style="display:flex;gap:20px"><p style="width:200px">Visit us</p><p style="width:200px">Hours</p></div></div>`,
			text: 'text 2 left',
		},
		{
			name: 'an icon and its text centered together as a row',
			block: `<p style="display:flex;justify-content:center;gap:8px"><span style="font-size:30px">*</span> 128 Brightside Way</p>`,
			text: 'text 1 centered',
		},
		{
			name: 'a left paragraph whose long lines span the block',
			block: `<p>${ 'Gentle care for the whole family '.repeat( 8 ) }</p>`,
			text: 'text 1 left',
		},
	] )( 'says where the text of a block sits: $name', async ( { block, text } ) => {
		const layout = await layoutOf(
			`<div class="wp-site-blocks"><footer><div class="wp-block-group" style="display:flow-root;width:1000px">${ block }</div><div></div></footer></div>`
		);
		// After the block's box; the px a text is off by is its font's, so any.
		expect( layout[ 1 ].split( '; ' )[ 1 ].replace( /\d+px/, 'Npx' ) ).toBe( text );
	} );

	it( "names the page's background where it shows between full-width blocks", async () => {
		const gap = ':where(.wp-site-blocks) > * + *, .is-layout-flow > * + * { margin-top: 24px }';
		const layout = await layoutOf( `<style>${ gap }</style><div class="wp-site-blocks">
			<header class="wp-block-template-part"><div class="wp-block-group" style="background:#10111a;height:90px"></div></header>
			<main class="wp-block-group is-layout-flow">
				<div class="wp-block-group alignfull hero" style="background:#10111a;height:500px"></div>
				<div class="wp-block-group alignfull stats" style="background:#2743c4;height:200px"></div>
				<div class="wp-block-group alignfull" style="padding:40px 0"><div class="card" style="background:#2743c4;height:160px"></div></div>
				<div class="wp-block-group alignfull" style="background:#10111a;height:200px"></div>
				<div class="wp-block-group" style="max-width:600px;margin-inline:auto;height:300px"></div>
				<div class="wp-block-group alignfull band" style="background:#2743c4;height:200px"></div>
			</main>
			<footer class="wp-block-template-part"><div class="wp-block-group" style="background:#10111a;height:90px"></div></footer>
		</div>` );
		// Not where the page's color meets the gap, as past a block's padding, which reads as its own space,
		// nor across a narrower block between two, which port eval24 redo run 1 read as a 1856px strip,
		// nor above a template part, which eval45's port closed by zeroing the theme's block gap.
		expect(
			layout.filter( ( line ) => line.includes( 'background' ) || line.startsWith( '  y' ) )
		).toEqual( [
			expect.stringMatching(
				/^The page's background shows as a strip between full-width blocks.*closes it with its own `"style":\{"spacing":\{"margin":\{"top":"0"\}\}\}`/
			),
			'  y 90–114 (24px), between header.wp-block-template-part and main.wp-block-group',
			'  y 614–638 (24px), between div.wp-block-group.alignfull.hero and div.wp-block-group.alignfull.stats',
		] );
	} );

	// The shapes of eval19's headers, in a 1000px viewport: a flex row of title,
	// navigation and button, as WordPress lays out a flex group and the
	// navigation's links, wrapping those that do not fit.
	const flex = 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center';
	const nav = `<nav class="wp-block-navigation"><ul class="wp-block-navigation__container" style="display:flex;flex-wrap:wrap;gap:28px;margin:0;padding:0;list-style:none">${ [
		'Home',
		'Services',
		'About',
		'Contact',
	]
		.map( ( link ) => `<li><a style="font-size:20px">${ link }</a></li>` )
		.join( '' ) }</ul></nav>`;
	const button = ( width: number ) =>
		`<div class="wp-block-buttons"><a class="wp-block-button__link" style="display:block;width:${ width }px">Book Appointment</a></div>`;
	it.each( [
		{
			name: 'one that fits',
			row: `<div class="wp-block-group" style="${ flex }"><p class="wp-block-site-title" style="width:300px">Brightside</p>${ nav }${ button(
				180
			) }</div>`,
			lines: [],
		},
		{
			// Branch run 5.
			name: 'a button that does not fit',
			row: `<div class="wp-block-group" style="${ flex }"><p class="wp-block-site-title" style="width:520px">Brightside Family Dental</p>${ nav }${ button(
				220
			) }</div>`,
			lines: [
				'The header\'s div.wp-block-group lays its 3 items out in a row, 1000px wide, and they take 2 lines: "Book Appointment" starts a line of its own, as the row wraps the items that do not fit; on one line they need Npx, Npx more than the row has.',
			],
		},
		{
			// Branch run 2: a row that does not wrap squeezes the navigation, whose links do.
			name: 'a navigation squeezed by a row that does not wrap',
			row: `<div class="wp-block-group" style="${ flex };flex-wrap:nowrap"><p class="wp-block-site-title" style="flex-shrink:0;width:520px">Brightside Family Dental</p>${ nav }<div style="flex-shrink:0">${ button(
				220
			) }</div></div>`,
			lines: [
				'The header\'s ul.wp-block-navigation__container lays its 4 items out in a row, 260px wide, and they take 2 lines: "Contact" starts a line of its own, as the row wraps the items that do not fit; on one line they need Npx, with their 28px gaps, Npx more than the row has in nav.wp-block-navigation in div.wp-block-group.',
			],
		},
		{
			name: 'a centered title above its navigation, which is no row',
			row: `<div class="wp-block-group" style="text-align:center"><p class="wp-block-site-title">Brightside</p>${ nav }</div>`,
			lines: [],
		},
	] )( 'names the rows of the header that wrap: $name', async ( { row, lines } ) => {
		const wraps = await open(
			`<div class="wp-site-blocks"><header class="wp-block-template-part">${ row }</header><main style="display:flex;flex-wrap:wrap"><p style="width:600px">a</p><p style="width:600px">b</p></main></div>`,
			pageHeaderWraps
		);
		// The width its links' text needs on one line is its font's, so any.
		expect(
			wraps.map( ( line ) =>
				line.replace( /; on one line.*/, ( tail ) => tail.replace( /\d+px(?! gaps)/g, 'Npx' ) )
			)
		).toEqual( lines );
	} );

	// Eval30 pivot port 1's header: a site title beside the navigation, whose
	// links and button share a wrapping row, the button on a line of its own.
	it( 'says how much wider than it a wrapping row its items need on one line', async () => {
		const links = [ 'Menu', 'Our Story', 'Private Events', 'Visit' ]
			.map( ( link ) => `<li style="width:80px"><a>${ link }</a></li>` )
			.join( '' );
		expect(
			await open(
				`<div class="wp-site-blocks"><header class="wp-block-template-part"><div class="wp-block-group" style="display:flex;gap:40px;width:1000px"><p class="wp-block-site-title" style="flex-shrink:0;width:500px">Loco Cantina</p><nav class="wp-block-navigation" style="flex:1;min-width:0"><div class="wp-block-navigation__responsive-container"><div class="wp-block-navigation__responsive-container-content" style="display:flex;flex-wrap:wrap;gap:24px"><ul class="wp-block-navigation__container" style="display:flex;flex-wrap:wrap;gap:24px;margin:0;padding:0;list-style:none">${ links }</ul><div class="wp-block-buttons"><a class="wp-block-button__link" style="display:block;width:120px">Enquire</a></div></div></div></nav></div></header></div>`,
				pageHeaderWraps
			)
		).toEqual( [
			// 4 links of 80px and their 3 gaps of 24px, a gap and the 120px button,
			// in the 460px the nav has beside the title and its 40px gap.
			'The header\'s div.wp-block-navigation__responsive-container-content lays its 2 items out in a row, 460px wide, and they take 2 lines: "Enquire" starts a line of its own, as the row wraps the items that do not fit; on one line they need 536px, with their 24px gaps, 76px more than the row has in nav.wp-block-navigation in div.wp-block-group.',
		] );
	} );

	// An item wider than the row shrinks to it, its text wrapping, so the
	// width it needs is its text's on one line, not its box's.
	it( 'counts a shrunk item of a wrapping row at its width on one line', async () => {
		const words = [ 'Menu', 'Story', 'Visit' ]
			.map(
				( word ) => `<span style="display:inline-block;width:100px;font-size:16px">${ word }</span>`
			)
			.join( ' ' );
		expect(
			await open(
				`<div class="wp-site-blocks"><header class="wp-block-template-part"><div class="wp-block-group" style="display:flex;width:1000px"><p class="wp-block-site-title" style="flex-shrink:0;width:750px">Loco Cantina</p><nav class="wp-block-navigation" style="display:flex;flex-wrap:wrap;gap:20px;font-size:0"><div class="links">${ words }</div><a class="wp-block-button__link" style="display:block;width:100px;font-size:16px">Enquire</a></nav></div></header></div>`,
				pageHeaderWraps
			)
		).toEqual( [
			// The 3 words of 100px, the 20px gap and the 100px button, in the 250px beside the title.
			'The header\'s nav.wp-block-navigation lays its 2 items out in a row, 250px wide, and they take 2 lines: "Enquire" starts a line of its own, as the row wraps the items that do not fit; on one line they need 420px, with their 20px gaps, 170px more than the row has.',
		] );
	} );

	it( 'says when the page is wider than its viewport, and what reaches past it', async () => {
		expect(
			await layoutOf( `<footer class="wp-block-template-part" style="height:20px"><div style="width:300px">
				<div class="wp-block-group footer-grid" style="width:1400px;height:10px"><p style="height:5px"></p></div>
				<div style="overflow:hidden"><div style="width:1600px;height:5px"></div></div>
				<div style="position:fixed;left:1200px;width:900px;height:5px"></div>
				<div class="bleed" style="margin-left:-40px;width:300px;height:5px"></div>
			</div></footer>` )
		).toEqual( [
			'footer.wp-block-template-part: y 0–20 (20px tall), x 0–1000',
			'  div.wp-block-group.footer-grid: y 0–10 (10px tall), x 0–1400',
			'  div: y 10–15 (5px tall), x 0–300',
			'  div: y 15–20 (5px tall), x 1200–2100',
			'  div.bleed: y 15–20 (5px tall), x -40–260',
			'The page is 1400px wide in a 1000px viewport, so it scrolls sideways.',
			'  div.wp-block-group.footer-grid reaches past it, x 0–1400, in footer.wp-block-template-part.',
		] );
	} );

	// As run h2h5's furniture site on mobile: one of several links, with no class of its own.
	it( 'names an element with no class of its own by its text', async () => {
		expect(
			(
				await layoutOf( `<main class="wp-block-group" style="height:20px"><p style="width:300px">
				<a href="#">See the pieces</a>
				<a href="#" style="display:inline-block;width:170px;margin-left:900px">Commission a piece</a>
			</p></main>` )
			).slice( -1 )
		).toEqual( [
			'  a "Commission a piece" reaches past it, x 900–1070, in main.wp-block-group.',
		] );
	} );

	// As run h2h5's climbing gym footer: an email that does not wrap in its column.
	// Text past the page's start edge widens nothing, as the page does not scroll there.
	it( 'names text that spills past its box when no box does', async () => {
		expect(
			(
				await layoutOf( `<footer style="height:20px"><div style="width:180px;margin-left:800px;font:20px/1 monospace">
				<p class="wp-block-paragraph">hello@climbinggym.com<br>Open daily</p>
				<p style="overflow:hidden">clipped@nowhere.example</p>
				<p style="text-indent:-900px">before@its.start</p>
			</div></footer>` )
			).slice( -2 )
		).toEqual( [
			'The page is 1052px wide in a 1000px viewport, so it scrolls sideways.',
			'  The text "hello@climbinggym.com" of p.wp-block-paragraph reaches past it, x 800–1052, wider than its 180px box, as the browser does not wrap it there, in footer.',
		] );
	} );

	it( 'counts the regions past its limit', async () => {
		const layout = await layoutOf( '<p style="height:5px"></p>'.repeat( 45 ) );
		expect( layout ).toHaveLength( 41 );
		expect( layout.at( -1 ) ).toBe( '…and 5 more' );
	} );

	it.each< [ string, string, string[] ] >( [
		[
			'a word wider than its column, which core lets the browser break',
			'<div class="wp-block-column" style="width:200px;margin-left:100px;word-break:break-word;overflow-wrap:break-word"><h1 class="wp-block-heading" style="font:40px/1 monospace;padding:0 10px">Everything fits</h1></div>',
			[
				'h1.wp-block-heading "Everything fits": the browser breaks "Everything" across lines, as the word (240px) is wider than its box (180px) in div.wp-block-column.',
			],
		],
		[
			'an email address wider than its column, by the whole address',
			'<p style="width:156px;margin-left:100px;overflow-wrap:break-word;font:12px/1 monospace">hello@pawswhiskers.shop</p>',
			[
				'p: the browser breaks "hello@pawswhiskers.shop" across lines, as the word (166px) is wider than its box (156px).',
			],
		],
		// eval28 redo port 1: a link's email measured by the link, inline, as 0px wide.
		[
			'an email address in a link, by the paragraph the link is in',
			'<p style="width:180px;margin-left:100px;overflow-wrap:break-word;font:12px/1 monospace">Write to <a href="mailto:ink@blacklanterntattoo.com">ink@blacklanterntattoo.com</a></p>',
			[
				'p "Write to ink@blacklanterntattoo.com": the browser breaks "ink@blacklanterntattoo.com" across lines, as the word (187px) is wider than its box (180px).',
			],
		],
		[
			'a word the page hyphenates',
			'<div lang="en" style="width:200px;margin-left:100px;word-break:break-word;hyphens:auto"><h1 style="font:40px/1 monospace">Everything</h1></div>',
			[],
		],
		[
			'words that wrap whole',
			'<p style="width:200px;margin-left:100px;font:20px/1 monospace">Every word here wraps whole</p>',
			[],
		],
		[
			'text against the left edge, and the right',
			'<p class="tagline" style="font:20px/1 monospace">Left<br>Again</p><p style="text-align:right;font:20px/1 monospace">Right</p>',
			[
				'p.tagline "Left Again": its text starts at the viewport\'s left edge (x 0).',
				'p "Right": its text ends at the viewport\'s right edge (x 1000).',
			],
		],
		// eval68 redo 1: a site title's mark and a button's fill flush with the window.
		[
			'a link whose mark or fill reaches the edge its text does not',
			'<style>.mark::before{content:"";position:absolute;left:0;top:6px;width:10px;height:10px;background:red}</style><p><a class="mark" style="position:relative;padding-left:18px;font:20px/1 monospace">Black Lantern</a></p><p style="text-align:right"><a class="book" style="display:inline-block;padding:8px 16px;background:#f40;font:20px/1 monospace">Book</a></p><p><a class="plain" style="padding-left:18px;font:20px/1 monospace">Plain</a></p>',
			[
				'a.mark "Black Lantern": its painted box starts at the viewport\'s left edge (x 0).',
				'a.book "Book": its painted box ends at the viewport\'s right edge (x 1000).',
			],
		],
		// As every theme of run h2h5 that left styles.spacing.padding unset.
		[
			"text against the edge of a block theme's page with core's 0px root padding",
			'<style>body{padding:0px;--wp--style--root--padding-left:0px}</style><div class="wp-site-blocks"><p class="tagline" style="font:20px/1 monospace">Left</p></div>',
			[
				`The theme's styles.spacing.padding, the padding WordPress puts between the page's content and the viewport's edges, is core's 0px (wp-includes/theme.json). Its "left" and "right", as Twenty Twenty-Five sets them to var:preset|spacing|50, pad every page's content from the edges; with settings.useRootPaddingAwareAlignments true, WordPress applies them inside each .has-global-padding container, so full-width blocks still reach the edges (get_root_layout_rules() in wp-includes/class-wp-theme-json.php).`,
				'p.tagline "Left": its text starts at the viewport\'s left edge (x 0).',
			],
		],
		// eval63 config 49: a ticker's nowrap line that never moved ran past the window.
		[
			'a line that runs past the right edge and stands still, clipped or not',
			'<div style="overflow:hidden"><p class="ticker" style="white-space:nowrap;padding-left:50px;font:20px/1 monospace">' +
				'Tune-ups · Wheel building · '.repeat( 6 ) +
				'</p></div>',
			[
				expect.stringMatching(
					/^p\.ticker "Tune-ups .*": its text runs on to x \d+, past the viewport's right edge, and stands still, so a visitor reads it cut off at x 1000\.$/
				),
			],
		],
		[
			"text against the edge of a block theme's page with root padding, as a full-width block reaches it",
			'<style>body{--wp--style--root--padding-left:24px;--wp--style--root--padding-right:24px}</style><div class="wp-site-blocks"><p class="tagline" style="font:20px/1 monospace">Left</p></div>',
			[ 'p.tagline "Left": its text starts at the viewport\'s left edge (x 0).' ],
		],
		[
			'text a visitor does not see, as screen-reader-text clips it',
			'<a class="screen-reader-text" style="position:absolute;left:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Skip to content</a>',
			[],
		],
		[
			'text inside the page padding',
			'<div style="padding:0 24px;font:20px/1 monospace"><p>Padded</p><p style="text-align:right">Padded</p></div>',
			[],
		],
	] )( 'states %s', async ( _name, body, lines ) => {
		expect( await textFitOf( body ) ).toEqual( lines );
	} );

	// eval20 picky port 2: a heading's "service" fit its column on the 1040px
	// desktop, and broke at 1280px, as its fluid size grew and the column did not.
	// eval63 stores3 1: a 3vw paragraph was body-sized at 1040px and a heading's size at 1280px.
	it( 'names the words that break, and the text that grows to a heading, where fluid font sizes are largest', async () => {
		const column = ( word: string ) =>
			`<h3 style="flex:1;min-width:0;overflow-wrap:break-word;font:900 clamp(25px, 1.563rem + ((1vw - 3.2px) * 1.93), 42px) sans-serif">${ word }</h3>`;
		const lines = await open(
			`<div style="display:flex;gap:24px;max-width:720px;margin:auto">${ [
				'Tune',
				'Brakes',
				'Wheels',
				'Services',
			]
				.map( column )
				.join(
					''
				) }</div><p style="font-size:clamp(24px, 3vw, 40px)">Each scarf takes two or three evenings to knit</p>${ '<p style="font-size:16px">Every hat is knitted by hand in small batches.</p>'.repeat(
				2
			) }`,
			async ( page ) => [
				...( await pageTextFit( page ) ).breaks,
				...( await pageWideText( page ) ),
				`${ page.viewportSize()?.width }`,
			]
		);
		expect( lines.map( ( line ) => line.replace( /\d+px\)/g, 'Npx)' ) ) ).toEqual( [
			expect.stringMatching( /^At 1600px wide, where WordPress's fluid font sizes have grown/ ),
			'  h3: the browser breaks "Services" across lines, as the word (Npx) is wider than its box (Npx).',
			'  p "Each scarf takes two or three evenings t…" is 40px, 2.5 times the 16px body text; text this large reads as a heading. A heading is a core/heading block; a quotation set large is a core/pullquote or core/quote block, whose blockquote holds it.',
			'1000',
		] );
	} );

	// eval-outcome.ts fails a P or LI of more than 30 characters past 2.25 times the body text.
	it.each< [ string, string, string[] ] >( [
		[
			'a paragraph 3 times the body text',
			'<p style="font-size:48px">Every tattoo starts with a conversation, then a sketch</p>',
			[
				'p "Every tattoo starts with a conversation,…" is 48px, 3 times the 16px body text; text this large reads as a heading. A heading is a core/heading block; a quotation set large is a core/pullquote or core/quote block, whose blockquote holds it.',
			],
		],
		[
			'a list item 2.5 times the body text',
			'<ul><li style="font-size:40px">Walk-ins welcome every Saturday at noon</li></ul>',
			[
				'li "Walk-ins welcome every Saturday at noon" is 40px, 2.5 times the 16px body text; text this large reads as a heading. A heading is a core/heading block; a quotation set large is a core/pullquote or core/quote block, whose blockquote holds it.',
			],
		],
		[ 'a heading', '<h2 style="font-size:48px">Every tattoo starts with a conversation</h2>', [] ],
		[
			'a pull quote',
			'<figure class="wp-block-pullquote"><blockquote><p style="font-size:48px">Every tattoo starts with a conversation</p></blockquote></figure>',
			[],
		],
		[ 'short text', '<p style="font-size:48px">Book a session today</p>', [] ],
		[
			'2.25 times the body text, no more',
			'<p style="font-size:36px">Every tattoo starts with a conversation</p>',
			[],
		],
		[
			'text a visitor does not see',
			'<p style="font-size:48px;visibility:hidden">Every tattoo starts with a conversation</p>',
			[],
		],
	] )( 'states text the size of a heading: %s', async ( _name, body, lines ) => {
		expect( await open( body, ( page ) => pageLargeText( page, 16 ) ) ).toEqual( lines );
	} );

	// eval63 config 13: a grain overlay at 3.5% opacity on body::after sent every
	// text to the capped screenshot measure, and the footer's ghost wordmark went unread.
	it( 'measures text under a faint texture laid over the page', async () => {
		const lines = await open(
			`<style>body{margin:0;background:#0a0a0b}body::after{content:"";position:fixed;inset:0;z-index:9000;pointer-events:none;opacity:.035;background-image:linear-gradient(#fff,#000)}</style>
			<p style="color:#1b2023">Northwind</p>`,
			pageContrast
		);
		expect( lines[ 1 ] ).toMatch(
			/^ {2}p "Northwind", at y \d+, is #1b2023 text on #0a0a0b, a contrast ratio of 1\.2:1\.$/
		);
	} );

	it( 'counts the lines past its limit', async () => {
		const lines = await textFitOf(
			Array.from( { length: 12 }, ( _, i ) => `<p class="p${ i }">x</p>` ).join( '' )
		);
		expect( lines ).toHaveLength( 11 );
		expect( lines.at( -1 ) ).toBe( '…and 2 more' );
	} );

	// eval7 picky 1: a theme's `html { scroll-behavior: smooth }` left text
	// below the first screen unread, as a scroll to it had not moved yet.
	// eval23 redo port 2: outlined text (a transparent fill, a stroke) shows its stroke.
	// eval25 picky port 1: a link's hover underline, a pseudo-element under its
	// text, left the header's unreadable navigation unmeasured.
	// eval38 grooming port 1: a theme's header link rule outweighed the button's
	// theme.json color, and the note named neither.
	it.each( [ '', 'html{scroll-behavior:smooth}' ] )(
		'names text a visitor cannot read against what is painted behind it (%s)',
		async ( smooth ) => {
			const lines = await open(
				`<style>${ smooth } body{color:#0b1633} h1,h2{color:#0b1633} .tall{height:2000px}</style>
			<div class="wp-block-group has-background" style="background:#0b1633"><p>Readable?</p></div>
			<div class="tall"></div>
			<div class="wp-block-group has-text-color has-background" style="background:#0b1633;color:#fff"><h2>Below the fold</h2><p>White</p></div>
			<div style="background:linear-gradient(#0b1633,#0b1633)"><p style="color:#fff">Over a gradient</p></div>
			<div style="position:relative"><span style="position:absolute;inset:0;background:#0b1633"></span><p style="position:relative;color:#fff">Over an overlay</p></div>
			<p style="color:rgba(11,22,51,.35)">Faded</p>
			<div class="wp-block-group has-text-color has-background" style="background:#0b1633;color:#1a2540"><p>Dim</p></div>
			<div style="background:#0b1633"><p style="color:transparent;-webkit-text-stroke:1px #c6e24b">Outlined</p><p style="color:transparent;-webkit-text-stroke:1px #1a2540">Outlined dim</p></div>
			<style>.u{position:relative;color:#1a2540}.u::after{content:"";position:absolute;left:0;top:100%;width:0;height:2px;background:#fff}.o{position:relative;color:#1a2540}.o::before{content:"";position:absolute;inset:0;background:#fff}</style>
			<div style="background:#0b1633"><a class="u">Underlined</a><p class="o">Over a pseudo-element</p></div>
			<style id="t-style-inline-css">.nav a{color:#35291f}\n/*# sourceURL=http://localhost/wp-content/themes/t/style.css */</style><style id="global-styles-inline-css">.wp-element-button{color:#fff;background:#b84933}</style>
			<div class="nav"><a class="wp-block-button__link wp-element-button">Book a groom</a></div>
			<div style="position:relative"><img src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'><rect width='9' height='9' fill='%23474c45'/></svg>" style="position:absolute;inset:0;width:100%;height:100%"><p class="kicker" style="position:relative;color:#e8590c">Bicycle parts</p><p style="position:relative;color:#fff">Over an image</p></div>`,
				// What it leaves of the style of the text it measures from a screenshot.
				async ( page ) => [
					...( await pageContrast( page ) ),
					await page.locator( '.kicker' ).getAttribute( 'style' ),
				]
			);
			expect( lines ).toEqual( [
				'Text a visitor cannot read, under the 3:1 contrast WCAG 2 asks of large text (4.5:1 of other text; success criterion 1.4.3):',
				'  p "Readable?", at y 0, is #0b1633 text on #0b1633, a contrast ratio of 1.0:1. The background is div.wp-block-group\'s, a block with a background color (has-background) and no text color of its own (has-text-color).',
				'  h2 "Below the fold", at y 2038, is #0b1633 text on #0b1633, a contrast ratio of 1.0:1. Its section sets the text color #ffffff, which the heading does not take: a heading color in theme.json (styles.elements.heading, styles.elements.h2 or styles.blocks.core/heading) is a rule on the heading itself, which wins over the color it would inherit.',
				'  p "Faded", at y 2140, is #aaaeb8 text on #ffffff, a contrast ratio of 2.2:1.',
				'  p "Dim", at y 2158, is #1a2540 text on #0b1633, a contrast ratio of 1.2:1.',
				'  p "Outlined dim", at y 2194, is #1a2540 text on #0b1633, a contrast ratio of 1.2:1.',
				'  a.u "Underlined", at y 2212, is #1a2540 text on #0b1633, a contrast ratio of 1.2:1. Its color comes from `.u` in a <style> element, the rule that wins for it.',
				'  a.wp-block-button__link.wp-element-button "Book a groom", at y 2248, is #35291f text on #b84933, a contrast ratio of 2.7:1. Its color comes from `.nav a` in /wp-content/themes/t/style.css, the rule that wins for it.',
				'  p.kicker "Bicycle parts", at y 2266, is #e8590c text over an image whose median color behind it is #474c45, a contrast ratio of 2.5:1.',
				'position:relative;color:#e8590c',
			] );
		}
	);

	// eval31 pileon port 4: a template's main, a constrained group laid out as a
	// grid of a sidebar and the content, gave the content the content size as
	// its max-width in its wider track, and its three testimonials a few words a line.
	const CONSTRAINED = `<style>
		:root { --wp--style--global--content-size: 620px; }
		.is-layout-constrained > :where(:not(.alignleft):not(.alignright):not(.alignfull)) { max-width: var(--wp--style--global--content-size); margin-left: auto !important; margin-right: auto !important; }
		.wp-block-group { box-sizing: border-box; }
		.site-grid { display: grid; grid-template-columns: 1fr 2fr; gap: 24px; }
		.reviews-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; }
		.talk-bubble { padding: 24px; }
		p { font: 16px/1.5 sans-serif; }
	</style>
	<main class="wp-block-group alignfull site-grid is-layout-constrained wp-block-group-is-layout-constrained">
		<header class="wp-block-template-part"><p>Sudsy Paws</p></header>
		<div class="wp-block-group site-main" style="padding:0 60px"><div class="wp-block-group reviews-grid is-layout-grid">
			${ [
				'“Bella came home smelling amazing and her coat has never been softer. She actually enjoys going!”',
				'“My anxious rescue pup is calm here. They were so patient and gentle, we found our forever groomer.”',
				'“The de-shedding spa changed everything. Hardly any fur on the couch now, and Cooper looks like a superstar.”',
				'“We drive forty minutes for Sudsy Paws, and every single visit has been worth it for our two terriers.”',
			]
				// The last a quote, measured as one with the paragraph it holds.
				.map( ( text, i ) =>
					i < 3
						? `<div class="wp-block-group talk-bubble"><p>${ text }</p></div>`
						: `<div class="wp-block-group talk-bubble"><blockquote class="wp-block-quote" style="margin:0"><p>${ text }</p></blockquote></div>`
				)
				.join( '' ) }
		</div></div>
	</main>`;

	it( 'names text squeezed to a few words a line, what narrows it, and the grid item a constrained layout caps', async () => {
		const page = await browser.newPage( { viewport: { width: 1000, height: 800 } } );
		try {
			await page.setContent( `<body style="margin:0">${ CONSTRAINED }</body>` );
			const lines = await pageSqueezedText( page );
			expect( lines ).toHaveLength( 6 );
			expect( lines[ 0 ] ).toBe(
				'Text squeezed into a narrow box, under 16 characters a line (two or three words; body text runs 45–90):'
			);
			// The site's main column stops at 620px in its 651px track, 500px inside
			// its padding; each of its three columns is 151px, and its text 103px
			// inside the bubble's padding.
			for ( const [ line, text ] of [
				[ lines[ 1 ], '“Bella came home smelling amazing and he…' ],
				[ lines[ 2 ], '“My anxious rescue pup is calm here. The…' ],
				[ lines[ 3 ], '“The de-shedding spa changed everything.…' ],
			] ) {
				const match = line.match(
					/^ {2}p "(.*)": 103px wide, (\d+) characters a line over (\d+) lines, in div\.wp-block-group\.talk-bubble in div\.wp-block-group\.reviews-grid\.$/
				);
				expect( match?.[ 1 ] ).toBe( text );
				expect( Number( match?.[ 2 ] ) ).toBeLessThan( 16 );
				expect( Number( match?.[ 3 ] ) ).toBeGreaterThan( 5 );
			}
			expect( lines[ 4 ] ).toBe( '  …and 1 more' );
			// At 1600px, the track grows to 1051px and the column stays at 620px.
			expect( lines[ 5 ] ).toBe(
				"  At 1600px wide, div.wp-block-group.site-main stops at its max-width, 620px, where its grid track gives it 1051px: WordPress gives each child of a constrained layout (.is-layout-constrained > *) the theme's content size as its max-width and auto side margins (wp_get_layout_definitions() in wp-includes/block-supports/layout.php), so a grid or flex item of one shrinks to it and centers in its track."
			);
			// It leaves the page at its viewport.
			expect( page.viewportSize() ).toEqual( { width: 1000, height: 800 } );
		} finally {
			await page.close();
		}
	} );

	it.each( [
		[
			'three cards of a wide grid',
			`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:24px;max-width:960px;margin:auto">${ '<div style="padding:24px"><p>A warm wash with gentle pet-safe suds, a full brush-out, towel dry, and a soft blow-dry finish.</p></div>'.repeat(
				3
			) }</div>`,
		],
		[
			'four cards of a wide grid',
			`<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:24px">${ '<div style="padding:16px"><p>Natural formulas designed to deliver vibrant, lasting results without harsh chemicals.</p></div>'.repeat(
				4
			) }</div>`,
		],
		[
			'a content column, its text in boxes of its links and emphasis on its lines',
			`<div style="max-width:620px;margin:auto"><p>At <a href="/">Sudsy Paws</a> we give your <em>best friend</em> a gentle, <strong>spa-like</strong> grooming experience — <a href="/">warm suds</a>, <em>soft brush strokes</em>, and a <strong>shiny fresh fluff</strong> they will <a href="/">show off</a> all week.</p></div>`,
		],
		[
			"a menu item's submenu, placed out of the flow",
			`<nav><ul style="display:flex;gap:24px;list-style:none"><li style="position:relative;width:60px">Services<ul style="position:absolute;top:100%;width:200px"><li>Managed services</li><li>Cyber security and business continuity planning</li><li>Cloud migration</li></ul></li></ul></nav>`,
		],
	] )( 'finds no squeezed text in %s', async ( _name, body ) => {
		expect(
			await open( `<style>p,li{font:16px/1.5 sans-serif}</style>${ body }`, pageSqueezedText )
		).toEqual( [] );
	} );

	it( 'names a sticky element its parent is too short to let stick', async () => {
		expect(
			await open(
				`<header class="wp-block-template-part"><div class="wp-block-group site-header has-background" style="position:sticky;top:0;height:80px"></div></header>
				<div class="tall" style="height:1000px"><nav class="toc" style="position:sticky;top:0;height:40px"></nav></div>
				<header class="wp-block-template-part" style="position:sticky;top:0"><div class="site-header" style="height:80px"></div></header>
				<div class="row" style="height:40px"><aside class="pin" style="position:sticky;top:10px;height:40px"></aside></div>
				<div style="height:60px"><p style="position:sticky;top:0;height:40px"></p></div>
				<div style="height:40px"><span style="display:block;position:relative;top:0;height:40px"></span></div>
				<div style="height:40px"><footer style="position:sticky;bottom:0;height:40px"></footer></div>`,
				pageSticky
			)
		).toEqual( [
			"`div.wp-block-group.site-header` is position: sticky inside `header.wp-block-template-part`, a wrapper exactly its height, so it scrolls away with that wrapper: a sticky element sticks within its parent's box. WordPress wraps each template part in that element, so the wrapper is the one to make sticky.",
			"`aside.pin` is position: sticky inside `div.row`, a wrapper exactly its height, so it scrolls away with that wrapper: a sticky element sticks within its parent's box.",
		] );
	} );

	it( "names the theme's rules that keep rendered elements from Global Styles, and the case each heading level renders in", async () => {
		expect(
			await open(
				`<style id="global-styles-inline-css">:root :where(h1, h2, h3, h4, h5, h6){text-transform:lowercase;font-weight:500}:root :where(.wp-block-site-title){font-weight:700}</style>
				<style id="ember-style-inline-css">.site-footer .wp-block-heading{text-transform:uppercase}h4{font-weight:500}</style>
				<style id="wp-block-library-inline-css">h3{font-style:italic;font-weight:bold}</style>
				<h2 class="wp-block-heading">Our work</h2>
				<h3 class="wp-block-heading">Tune-ups</h3>
				<h2 class="wp-block-heading" style="text-transform:none">Normal title</h2>
				<footer class="site-footer"><h4 class="wp-block-heading">Hours</h4><h4 class="wp-block-heading">Good to know</h4></footer>`,
				async ( page ) => [
					...( await pageGlobalStyleOverrides( page ) ),
					...( await pageHeadingCase( page ) ),
				]
			)
		).toEqual( [
			'`.site-footer .wp-block-heading` in the style element #ember-style-inline-css sets text-transform: uppercase where Global Styles set lowercase for `h1, h2, h3, h4, h5, h6`, on h4 "Hours", h4 "Good to know".',
			'h2 lowercase',
			'h3 lowercase',
			'h2 none',
			'h4 uppercase',
		] );
	} );

	it( 'names a button that shows no text', async () => {
		const hidden =
			'<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Submitting form</span>';
		expect(
			await open(
				`<div class="wp-block-jetpack-button"><button class="wp-block-button__link" type="submit">${ hidden }</button></div>
				<div class="wp-block-buttons"><a class="wp-block-button__link wp-element-button" href="#" style="display:inline-block;padding:12px 24px"></a></div>
				<input type="submit" value="">
				<button class="toggle">${ hidden }<svg width="24" height="24"></svg></button>
				<div class="wp-block-jetpack-button"><button class="wp-block-button__link">Send</button></div>
				<input type="submit" value="Send">
				<button style="display:none"></button>
				<style>.eye::before{content:"";display:block;width:20px;height:20px;background-image:url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>')}.font::after{content:"\\e010"}.zoom::before{content:"";display:block;width:10px;height:10px;border:2px solid #000}.bare::before{content:"";display:block;width:10px;height:10px}</style>
				<button class="eye" type="button" style="width:20px;height:20px"></button>
				<button class="font" type="button"></button>
				<a class="zoom" href="#" role="button" style="display:block;width:36px;height:36px"></a>
				<button class="bare" type="button" style="width:20px;height:20px"></button>`,
				pageBlankButtons
			)
		).toEqual( [
			'The button `div.wp-block-jetpack-button > button.wp-block-button__link` shows no text: a visitor sees a blank button.',
			'The button `div.wp-block-buttons > a.wp-block-button__link.wp-element-button` shows no text: a visitor sees a blank button.',
			'The button `input` shows no text: a visitor sees a blank button.',
			'The button `button.bare` shows no text: a visitor sees a blank button.',
		] );
	} );

	// eval46 vinyl port 2 wrote "it\u2019s gone" in a paragraph; trunk grooming 1 "Bath u0026 Brush".
	it( 'names a font face the page uses that did not load', async () => {
		expect(
			await open(
				`<style>@font-face{font-family:Gone;font-weight:400;src:url(http://127.0.0.1:9/gone.woff2)}@font-face{font-family:Unused;src:url(http://127.0.0.1:9/unused.woff2)}</style><p style="font-family:Gone">Text</p>`,
				pageBreakage
			)
		).toEqual( [
			'The font Gone 400 normal did not load, so a visitor sees the fallback font in its place.',
		] );
	} );

	it( 'names text that shows a JSON escape', async () => {
		expect(
			await open(
				`<p class="wp-block-paragraph">Most are one-of-a-kind \\u2014 when it\\u2019s gone, it\\u2019s gone.</p>
				<h3 class="wp-block-heading">Bath u0026 Brush</h3>
				<p>Menu u0026amp; more</p>
				<code>"\\u2019"</code>
				<p style="display:none">it\\u2019s</p>
				<p>Unit u0123b and the u00 bus</p>`,
				pageEscapedText
			)
		).toEqual( [
			'`p.wp-block-paragraph` shows \\u2014 where \u2014 belongs, \\u2019 where \u2019 belongs: "Most are one-of-a-kind \\u2014 when it\\u2019s gone,…". Only a block comment\'s attributes are JSON (json_decode() in WP_Block_Parser::next_token()); its HTML prints as written, so write the character itself.',
			'`h3.wp-block-heading` shows u0026 where & belongs: "Bath u0026 Brush". Only a block comment\'s attributes are JSON (json_decode() in WP_Block_Parser::next_token()); its HTML prints as written, so write the character itself.',
			'`p` shows u0026 where & belongs: "Menu u0026amp; more". Only a block comment\'s attributes are JSON (json_decode() in WP_Block_Parser::next_token()); its HTML prints as written, so write the character itself.',
		] );
	} );
} );
