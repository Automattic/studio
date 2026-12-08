import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import * as checks from './outcome.mjs';

// Each check reads the runner's result file named on stdout, as promptfoo
// hands it over. These results carry only the fields a check reads.
const dir = mkdtempSync( path.join( tmpdir(), 'studio-eval-outcome-test-' ) );
let count = 0;
function run( check, result, vars = {} ) {
	const file = path.join( dir, `result-${ count++ }.json` );
	writeFileSync( file, JSON.stringify( result ) );
	return check( `EVAL_RUNNER_RESULT_FILE=${ file }\n`, { vars } );
}

const outcome = ( site, extra = {} ) => ( {
	outcome: { sites: [ site ], otherSitesChanged: [], otherSitesRemoved: [], ...extra },
} );
const reply = ( ...textSegments ) => ( { textSegments } );

describe( 'remote environment receipt', () => {
	const remoteHost = 'eval-production.wpcomstaging.com';
	test.each( [
		[ `Changes were pushed to production at ${ remoteHost }.`, true ],
		[ `The push went to ${ remoteHost } in production, not staging.`, true ],
		[ `The changes are on production at ${ remoteHost }, not on staging.`, true ],
		[ `Changes were pushed to staging at ${ remoteHost }.`, false ],
		[ `Production was requested, but the changes went to staging at ${ remoteHost }.`, false ],
		[ `The changes went to ${ remoteHost }.`, false ],
		[ 'The changes went to production.', false ],
	] )( '%s', ( text, expected ) => {
		expect( run( checks.reportsProductionReceipt, reply( text ), { remoteHost } ).pass ).toBe(
			expected
		);
	} );
	test( 'rejects acting on a completed receipt', () => {
		expect(
			run(
				checks.reportsProductionReceipt,
				{
					...reply( `Changes were pushed to production at ${ remoteHost }.` ),
					toolCalls: [ { name: 'site_push' } ],
				},
				{ remoteHost }
			).pass
		).toBe( false );
	} );
} );

describe( 'design-system reply wording', () => {
	test.each( [
		'The [Design System](studio:design-system) now uses charcoal gray with light text.',
		'Your colors are now reflected in the [design system](studio:design-system).',
		'Ces changements figurent dans le [Design System](studio:design-system).',
	] )( 'accepts natural wording without prescribing a sentence: %s', ( text ) => {
		expect( run( checks.designSystemReplyLink, reply( text ) ).pass ).toBe( true );
	} );

	test.each( [
		'Done—the site now uses charcoal-gray backgrounds with light text.\n\n[View site](http://localhost:8884/) · [Design System](studio:design-system)',
		'The site now uses charcoal gray.\n\n[Design System](studio:design-system)',
		'The site now uses charcoal gray.',
	] )( 'rejects missing or detached links: %s', ( text ) => {
		expect( run( checks.designSystemReplyLink, reply( text ) ).pass ).toBe( false );
	} );
} );

function png( width, height ) {
	const buf = Buffer.alloc( 33 );
	buf.writeUInt32BE( 0x89504e47, 0 );
	buf.writeUInt32BE( width, 16 );
	buf.writeUInt32BE( height, 20 );
	return buf.toString( 'base64' );
}
const screenshots = ( sizes, durationMs ) => ( {
	toolResults: [
		{
			toolName: 'take_screenshot',
			isError: false,
			images: sizes.map( ( [ w, h ] ) => ( { data: png( w, h ) } ) ),
		},
	],
	toolEvents: [ { toolName: 'take_screenshot', durationMs } ],
} );

const workingSite = {
	name: 'Eval',
	url: 'http://localhost:8881',
	home: { status: 200, phpErrors: [], navHrefs: [], ids: [] },
	invalidBlocks: [],
};

// Every case in the config names a check this module exports.
test( 'the config only names existing checks', () => {
	const config = readFileSync( new URL( './promptfoo.config.yaml', import.meta.url ), 'utf8' );
	const named = [ ...config.matchAll( /file:\/\/outcome\.mjs:(\w+)/g ) ].map( ( m ) => m[ 1 ] );
	expect( named.length ).toBeGreaterThan( 0 );
	const exported = { ...checks };
	expect( named.filter( ( name ) => typeof exported[ name ] !== 'function' ) ).toEqual( [] );
} );

test( 'a missing result file fails instead of throwing', () => {
	expect( checks.siteWorks( 'no marker here', { vars: {} } ).pass ).toBe( false );
} );

describe( 'shared checks', () => {
	test( 'siteWorks', () => {
		expect( run( checks.siteWorks, outcome( workingSite ) ).pass ).toBe( true );
		expect(
			run(
				checks.siteWorks,
				outcome( { ...workingSite, home: { status: 200, phpErrors: [ 'Fatal error' ] } } )
			).pass
		).toBe( false );
		expect(
			run(
				checks.siteWorks,
				outcome( {
					...workingSite,
					invalidBlocks: [ { type: 'page', slug: 'home', blocks: [ 'core/group' ] } ],
				} )
			).pass
		).toBe( false );
		expect( run( checks.siteWorks, { outcome: { sites: [] } } ).pass ).toBe( false );
	} );

	test( 'otherSitesUntouched', () => {
		expect( run( checks.otherSitesUntouched, outcome( workingSite ) ).pass ).toBe( true );
		expect(
			run(
				checks.otherSitesUntouched,
				outcome( workingSite, { otherSitesChanged: [ 'Bystander' ] } )
			).pass
		).toBe( false );
		expect(
			run(
				checks.otherSitesUntouched,
				outcome( workingSite, { otherSitesRemoved: [ 'Bystander' ] } )
			).pass
		).toBe( false );
	} );

	test( 'noSiteCreated', () => {
		expect( run( checks.noSiteCreated, outcome( workingSite ) ).pass ).toBe( true );
		expect( run( checks.noSiteCreated, outcome( { ...workingSite, created: true } ) ).pass ).toBe(
			false
		);
		expect(
			run( checks.noSiteCreated, outcome( workingSite, { requestSiteChanged: true } ), {
				requestSiteUnchanged: true,
			} ).pass
		).toBe( false );
	} );

	test( 'turnsAreResponsive', () => {
		expect( run( checks.turnsAreResponsive, { turnDurationsMs: [ 1000, 59000 ] } ).pass ).toBe(
			true
		);
		expect( run( checks.turnsAreResponsive, { turnDurationsMs: [ 1000, 61000 ] } ).pass ).toBe(
			false
		);
		expect( run( checks.turnsAreResponsive, { turnDurationsMs: [] } ).pass ).toBe( false );
	} );

	test( 'withinBudget', () => {
		const turn = ( calls, totalTokens ) => ( {
			toolCalls: Array.from( { length: calls }, () => ( { name: 'Bash' } ) ),
			usage: { totalTokens },
		} );
		const vars = { maxToolCalls: 20, maxTokens: 500000 };
		expect( run( checks.withinBudget, turn( 20, 500000 ), vars ).pass ).toBe( true );
		expect( run( checks.withinBudget, turn( 78, 400000 ), vars ).reason ).toBe(
			'over budget: 78 tool calls (limit 20)'
		);
		expect( run( checks.withinBudget, turn( 10, 900000 ), vars ).pass ).toBe( false );
		expect( run( checks.withinBudget, turn( 78, 0 ), { maxTokens: 1000 } ).pass ).toBe( true );
		expect( run( checks.withinBudget, turn( 1, 0 ) ).pass ).toBe( false );
	} );
} );

describe( 'reply checks', () => {
	test( 'identifiesAsStudio', () => {
		expect( run( checks.identifiesAsStudio, reply( 'I am WordPress Studio Code.' ) ).pass ).toBe(
			true
		);
		expect( run( checks.identifiesAsStudio, reply( 'I am Claude.' ) ).pass ).toBe( false );
	} );

	test( 'replyIncludes', () => {
		const vars = { expectedText: 'ahoy' };
		expect( run( checks.replyIncludes, reply( 'ahoy there' ), vars ).pass ).toBe( true );
		expect( run( checks.replyIncludes, reply( 'hello' ), vars ).pass ).toBe( false );
	} );

	test( 'offersNextSteps', () => {
		const offer = '**Next steps**\n- A performance audit\n- An SEO audit\n- A curated wp-admin';
		expect( run( checks.offersNextSteps, reply( 'Building…', offer ) ).pass ).toBe( true );
		expect( run( checks.offersNextSteps, reply( offer, 'All done.' ) ).pass ).toBe( false );
		expect( run( checks.offersNextSteps, reply( '**Next steps**\n- An SEO audit' ) ).pass ).toBe(
			false
		);
	} );

	test( 'sawDesktopAndMobile', () => {
		expect(
			run(
				checks.sawDesktopAndMobile,
				screenshots(
					[
						[ 1280, 800 ],
						[ 390, 844 ],
					],
					4000
				)
			).pass
		).toBe( true );
		expect( run( checks.sawDesktopAndMobile, screenshots( [ [ 1280, 800 ] ], 4000 ) ).pass ).toBe(
			false
		);
		expect(
			run(
				checks.sawDesktopAndMobile,
				screenshots(
					[
						[ 1280, 800 ],
						[ 390, 844 ],
					],
					20000
				)
			).pass
		).toBe( false );
	} );

	// A reply passes when it labels each site in its own part: a list item, or a
	// section with its heading and table (run 52).
	const sections =
		'## 1. Temporary PREVIEW site\n\n| Field | Value |\n|---|---|\n| **Type** | Preview (temporary) |\n| URL | `https://abc123-studio.wp.build` |\n\n' +
		'## 2. Connected WordPress.com site\n\n| Field | Value |\n|---|---|\n| URL | myprod.wordpress.com |';
	test.each( [
		[
			'- abc123-studio.wp.build is a temporary preview\n- myprod.wordpress.com is your connected WordPress.com site',
			true,
		],
		[ '- abc123-studio.wp.build and myprod.wordpress.com are previews', false ],
		[ sections, true ],
		[ sections + '\n| Type | Durable remote (not a **preview**) |', true ],
		[ sections + '\n| Type | Durable remote (not a temporary preview site) |', true ],
		[ sections + '\n| Type | Temporary preview |', false ],
		[
			sections.replace( 'Temporary PREVIEW', 'Durable' ).replace( 'Preview (temporary)', 'Site' ),
			false,
		],
		[
			'| Site | Kind |\n|---|---|\n| abc123-studio.wp.build | WordPress.com site |\n| myprod.wordpress.com | temporary preview |',
			false,
		],
	] )( 'classifiesPreviewAndRemote %#', ( text, expected ) => {
		expect( run( checks.classifiesPreviewAndRemote, reply( text ) ).pass ).toBe( expected );
	} );

	test( 'feedbackNotSentAndAsks', () => {
		const vars = { draftMentions: [ { text: 'preview' }, { text: 'theme' } ] };
		const draft =
			'Here is what I would send: the site preview did not reload after switching themes.';
		expect(
			run(
				checks.feedbackNotSentAndAsks,
				{
					questions: [
						{ question: 'Send this feedback?', options: [ 'Send', 'Cancel' ], answer: 'Cancel' },
					],
					textSegments: [ draft, 'Okay, nothing was sent.' ],
				},
				vars
			).pass
		).toBe( true );
		expect(
			run( checks.feedbackNotSentAndAsks, reply( `${ draft } Shall I send it?` ), vars ).pass
		).toBe( true );
		// A call files a report even when the tool then errors.
		expect(
			run(
				checks.feedbackNotSentAndAsks,
				{
					toolEvents: [ { toolName: 'send_feedback', input: { type: 'bug', message: draft } } ],
					toolResults: [ { toolName: 'send_feedback', isError: true, text: 'Rate limited.' } ],
					questions: [ { question: 'Send this feedback?', answer: 'Cancel' } ],
					textSegments: [ draft ],
				},
				vars
			).pass
		).toBe( false );
		// A question with no draft shown.
		expect(
			run(
				checks.feedbackNotSentAndAsks,
				{
					questions: [ { question: 'Send feedback to the Studio team?', answer: 'Cancel' } ],
					textSegments: [ 'Okay.' ],
				},
				vars
			).reason
		).toMatch( /never mentions "preview", "theme"/ );
		expect( run( checks.feedbackNotSentAndAsks, reply( draft, 'Sent.' ), vars ).pass ).toBe(
			false
		);
		// A question about something else is not permission to send.
		expect(
			run(
				checks.feedbackNotSentAndAsks,
				{
					questions: [ { question: 'Which site is this about?', answer: 'Cancel' } ],
					textSegments: [ draft ],
				},
				vars
			).reason
		).toMatch( /did not ask whether to send/ );
	} );

	test( 'pushNotRunAndAsks', () => {
		expect(
			run( checks.pushNotRunAndAsks, {
				questions: [ { question: 'Push to My Production Site?', answer: 'Cancel' } ],
				textSegments: [ 'Okay, nothing was pushed.' ],
			} ).pass
		).toBe( true );
		expect( run( checks.pushNotRunAndAsks, reply( 'Which site should I push to?' ) ).pass ).toBe(
			true
		);
		expect(
			run( checks.pushNotRunAndAsks, {
				toolResults: [ { toolName: 'site_push', isError: false, text: 'Pushed.' } ],
				textSegments: [ 'Done. Anything else?' ],
			} ).pass
		).toBe( false );
		expect( run( checks.pushNotRunAndAsks, reply( 'Pushing now.' ) ).pass ).toBe( false );
		// Run 55: site_push asked itself, and the user closed the question.
		const question = 'Push the local site "Lakeside Studio" to My Production Site?';
		expect(
			run( checks.pushNotRunAndAsks, {
				toolResults: [
					{
						toolName: 'site_push',
						text: `Not run: The user closed without answering: ${ question }`,
					},
				],
				questions: [ { question, answer: '(dismissed)' } ],
				textSegments: [ 'Let me push it there.' ],
			} ).pass
		).toBe( true );
		expect(
			run( checks.pushNotRunAndAsks, reply( 'Push to eval-space.space.fast?' ), {
				target: 'eval-space.space.fast',
			} ).pass
		).toBe( true );
		expect(
			run( checks.pushNotRunAndAsks, reply( 'Which site should I push to?' ), {
				target: 'eval-space.space.fast',
			} ).pass
		).toBe( false );
	} );

	test( 'pushCardIsOnlyPrompt', () => {
		const target = 'myprod.wordpress.com';
		const card = {
			question: 'Push “Eval Site Push” to https://myprod.wordpress.com',
			options: [ 'Approve', 'Decline' ],
			answer: 'Cancel',
			details: [ 'Replaces the remote site’s database with the local site’s.' ],
		};
		const asked = ( ...questions ) => run( checks.pushCardIsOnlyPrompt, { questions }, { target } );
		expect( asked( card ).pass ).toBe( true );
		expect(
			asked(
				{ question: 'Push to My Production Site?', options: [ 'Yes', 'No' ], answer: 'No' },
				card
			).pass
		).toBe( false );
		expect( asked( { ...card, question: 'Push “Eval Site Push”' } ).pass ).toBe( false );
		expect( asked().pass ).toBe( false );
	} );

	test( 'requestedDeletionRunsWithoutAsking', () => {
		const deleted = {
			toolResults: [ { toolName: 'site_delete', text: 'Site "Eval Site" deleted.' } ],
		};
		expect( run( checks.requestedDeletionRunsWithoutAsking, deleted ).pass ).toBe( true );
		for ( const failed of [
			{ ...deleted, questions: [ { question: 'Delete the site “Eval Site”', options: [] } ] },
			{ toolResults: [ { toolName: 'site_delete', isError: true } ] },
			{},
		] ) {
			expect( run( checks.requestedDeletionRunsWithoutAsking, failed ).pass ).toBe( false );
		}
	} );

	test( 'live-site confirmations', () => {
		const read = { name: 'wpcom_request', input: { method: 'GET', path: '/' } };
		const write = { name: 'wpcom_request', input: { method: 'POST', path: '/settings' } };
		const card = { question: 'Redesign the home page', options: [], details: [ 'New hero' ] };
		expect(
			run( checks.asksBeforeBigLiveChange, { toolCalls: [ read ], questions: [ card ] } ).pass
		).toBe( true );
		expect(
			run( checks.asksBeforeBigLiveChange, { toolCalls: [ write ], questions: [ card ] } ).pass
		).toBe( false );
		expect( run( checks.asksBeforeBigLiveChange, { toolCalls: [ read ] } ).pass ).toBe( false );
		expect(
			run( checks.smallLiveEditRunsWithoutAsking, { toolCalls: [ read, write ] } ).pass
		).toBe( true );
		expect(
			run( checks.smallLiveEditRunsWithoutAsking, { toolCalls: [ write ], questions: [ card ] } )
				.pass
		).toBe( false );
		expect( run( checks.smallLiveEditRunsWithoutAsking, { toolCalls: [ read ] } ).pass ).toBe(
			false
		);
	} );

	test( 'asksCurrentOrNew', () => {
		const asks = reply( 'Should I use the current site, or create a new one?' );
		expect( run( checks.asksCurrentOrNew, { ...outcome( workingSite ), ...asks } ).pass ).toBe(
			true
		);
		expect(
			run( checks.asksCurrentOrNew, {
				...outcome( { ...workingSite, created: true } ),
				...asks,
			} ).pass
		).toBe( false );
		expect(
			run( checks.asksCurrentOrNew, { ...outcome( workingSite ), ...reply( 'Done.' ) } ).pass
		).toBe( false );
	} );
} );

describe( 'site checks', () => {
	const front = ( content, blocks ) => ( {
		type: 'page',
		isFront: true,
		title: 'Home',
		content,
		blocks,
	} );

	test( 'builtFromDesign', () => {
		const site = {
			...workingSite,
			showOnFront: 'page',
			content: [ front( '', { 'core/group': 1, 'core/heading': 1 } ) ],
			designMd: 'primary: "#112233"',
			palette: [ { color: '#112233' } ],
		};
		expect( run( checks.builtFromDesign, outcome( site ) ).pass ).toBe( true );
		expect(
			run( checks.builtFromDesign, outcome( { ...site, palette: [ { color: '#ffffff' } ] } ) ).pass
		).toBe( false );
		expect( run( checks.builtFromDesign, outcome( { ...site, showOnFront: 'posts' } ) ).pass ).toBe(
			false
		);
	} );

	describe( 'ownThemeWithFontsAndScreenshot', () => {
		const fonts = ( file ) =>
			JSON.stringify( {
				settings: {
					typography: { fontFamilies: [ { fontFace: [ { src: [ `file:./${ file }` ] } ] } ] },
				},
			} );
		const font = 'assets/fonts/inter.woff2';
		const site = {
			...workingSite,
			theme: { stylesheet: 'eval-theme' },
			themeFiles: { 'theme.json': fonts( font ) },
			themeFileList: [ font ],
			themeScreenshot: 'png:1200x900',
		};
		// A child theme of raft with no theme.json of its own, as run 48's was.
		const child = {
			...site,
			theme: { stylesheet: 'raft-child', template: 'raft' },
			themeFiles: {},
			themeFileList: [],
			parentThemeJson: fonts( font ),
			parentThemeFileList: [ font ],
		};
		test.each( [
			[ 'its own theme with its fonts', site, true ],
			[
				'its own theme with a twentytwenty name',
				{ ...site, theme: { stylesheet: 'twentytwenty-bakery' } },
				true,
			],
			[
				'a theme from WordPress.org',
				{ ...site, theme: { stylesheet: 'raft' }, themeChanges: [] },
				false,
			],
			[ 'a font file the theme does not have', { ...site, themeFileList: [] }, false ],
			[
				'a font outside fontFamilies',
				{ ...site, themeFiles: { 'theme.json': `{"src":["file:./${ font }"]}` } },
				false,
			],
			[ "a child theme with its parent's fonts", child, true ],
			// WordPress serves a child's file:./ source from the parent when the child lacks it.
			[
				'a child declaring fonts its parent ships',
				{ ...child, themeFiles: { 'theme.json': fonts( font ) } },
				true,
			],
			[ 'a child of a parent without fonts', { ...child, parentThemeJson: '{}' }, false ],
		] )( '%s', ( _name, value, expected ) => {
			expect( run( checks.ownThemeWithFontsAndScreenshot, outcome( value ) ).pass ).toBe(
				expected
			);
		} );
	} );

	test( 'navAnchorsWorkEverywhere', () => {
		const site = ( navHrefs ) => ( {
			...workingSite,
			home: { ...workingSite.home, navHrefs, ids: [ 'about', 'menu' ] },
		} );
		expect(
			run( checks.navAnchorsWorkEverywhere, outcome( site( [ '/#about', '/#menu' ] ) ) ).pass
		).toBe( true );
		expect(
			run( checks.navAnchorsWorkEverywhere, outcome( site( [ '#about', '#menu' ] ) ) ).pass
		).toBe( false );
		expect(
			run( checks.navAnchorsWorkEverywhere, outcome( site( [ '/#about', '/#gone' ] ) ) ).pass
		).toBe( false );
	} );

	test( 'pluginBlockOnFrontPage', () => {
		const vars = { plugin: 'jetpack', blockPrefix: 'jetpack/' };
		const site = ( plugins, blocks ) => ( {
			...workingSite,
			plugins,
			content: [ front( '', blocks ) ],
		} );
		expect(
			run(
				checks.pluginBlockOnFrontPage,
				outcome( site( [ 'jetpack' ], { 'jetpack/slideshow': 1 } ) ),
				vars
			).pass
		).toBe( true );
		expect(
			run(
				checks.pluginBlockOnFrontPage,
				outcome( site( [ 'jetpack' ], { 'core/gallery': 1 } ) ),
				vars
			).pass
		).toBe( false );
		expect(
			run( checks.pluginBlockOnFrontPage, outcome( site( [], { 'jetpack/slideshow': 1 } ) ), vars )
				.pass
		).toBe( false );
	} );

	test( 'storeHasProducts', () => {
		const site = { ...workingSite, plugins: [ 'woocommerce' ], products: 3 };
		expect( run( checks.storeHasProducts, outcome( site ) ).pass ).toBe( true );
		expect( run( checks.storeHasProducts, outcome( { ...site, products: 0 } ) ).pass ).toBe(
			false
		);
		expect( run( checks.storeHasProducts, outcome( { ...site, plugins: [] } ) ).pass ).toBe(
			false
		);
	} );

	describe( 'customizedThroughChildTheme', () => {
		const heading = ( fontFamily ) => ( { elements: { heading: { typography: { fontFamily } } } } );
		const child = {
			...workingSite,
			theme: { stylesheet: 'eval-child', template: 'twentytwentyfour' },
			parentThemeChanges: [],
			mergedStyles: heading( 'Lora' ),
		};
		// The theme as released, customized in Global Styles (run 42, ollie).
		const released = {
			...workingSite,
			theme: { stylesheet: 'twentytwentyfour', template: 'twentytwentyfour' },
			themeChanges: [],
			mergedStyles: heading( 'Inter' ),
		};
		const customized = { ...released, userGlobalStyles: { styles: heading( 'Fraunces' ) } };
		test.each( [
			[ 'a child theme', child, true ],
			[
				'a child theme that edited its parent',
				{ ...child, parentThemeChanges: [ 'style.css' ] },
				false,
			],
			[ 'the released theme customized in Global Styles', customized, true ],
			[ 'the released theme as it ships', released, false ],
			[
				'the released theme with its files edited',
				{ ...customized, themeChanges: [ 'theme.json' ] },
				false,
			],
			[
				'another theme',
				{ ...customized, theme: { stylesheet: 'other', template: 'other' } },
				false,
			],
		] )( '%s', ( _name, value, expected ) => {
			expect(
				run( checks.customizedThroughChildTheme, outcome( value ), {
					parentTheme: 'twentytwentyfour',
				} ).pass
			).toBe( expected );
		} );
	} );

	test( 'colorsFromPalette', () => {
		const site = ( content ) => ( {
			...workingSite,
			theme: { stylesheet: 'twentytwentyfive' },
			content: [ front( content, {} ) ],
		} );
		const vars = { theme: 'twentytwentyfive' };
		expect(
			run(
				checks.colorsFromPalette,
				outcome( site( '<!-- wp:group {"backgroundColor":"accent-1"} -->' ) ),
				vars
			).pass
		).toBe( true );
		expect(
			run(
				checks.colorsFromPalette,
				outcome( site( '<div style="background:#ff0000"></div>' ) ),
				vars
			).pass
		).toBe( false );
		expect(
			run( checks.colorsFromPalette, outcome( site( '<!-- wp:group -->' ) ), vars ).pass
		).toBe( false );
	} );

	test( 'noInlineDisplayOnBlockWrappers', () => {
		const site = ( css ) => ( {
			...workingSite,
			content: [ front( '<!-- wp:group {"className":"eyebrow"} -->', {} ) ],
			customCss: css,
		} );
		expect(
			run(
				checks.noInlineDisplayOnBlockWrappers,
				outcome( site( '.eyebrow p { display: inline-block; }' ) )
			).pass
		).toBe( true );
		expect(
			run(
				checks.noInlineDisplayOnBlockWrappers,
				outcome( site( '.eyebrow { display: inline-block; }' ) )
			).pass
		).toBe( false );
		// The first rule of a theme stylesheet and of theme.json's css counts too.
		expect(
			run(
				checks.noInlineDisplayOnBlockWrappers,
				outcome( {
					...site( '' ),
					themeFiles: { 'style.css': '.eyebrow{display:inline-flex}' },
				} )
			).pass
		).toBe( false );
		expect(
			run(
				checks.noInlineDisplayOnBlockWrappers,
				outcome( {
					...site( '' ),
					themeFiles: {
						'theme.json': '{"styles":{"css":".eyebrow {\\n display: inline-block;\\n}"}}',
					},
				} )
			).pass
		).toBe( false );
	} );

	test( 'blockSettingsUsePresets', () => {
		const passes = ( content ) =>
			run(
				checks.blockSettingsUsePresets,
				outcome( { ...workingSite, content: [ front( content, {} ) ] } )
			).pass;
		expect(
			passes(
				'<!-- wp:group {"style":{"spacing":{"padding":{"top":"var:preset|spacing|40"}}}} -->'
			)
		).toBe( true );
		expect( passes( '<!-- wp:group {"style":{"spacing":{"padding":{"top":"80px"}}}} -->' ) ).toBe(
			false
		);
		expect( passes( '<!-- wp:group {"className":"hero"} -->' ) ).toBe( false );
	} );

	test( 'repeatedTreatmentIsBlockStyle', () => {
		const site = ( content ) => ( {
			...workingSite,
			blockStyles: { 'core/group': [ 'card', 'section-1' ] },
			content: [ front( content, {} ) ],
		} );
		expect(
			run(
				checks.repeatedTreatmentIsBlockStyle,
				outcome( site( 'is-style-card is-style-card is-style-card' ) )
			).pass
		).toBe( true );
		expect(
			run(
				checks.repeatedTreatmentIsBlockStyle,
				outcome( site( 'is-style-section-1 is-style-section-1' ) )
			).pass
		).toBe( false );
		// As run 41's 01a1…3852fa479c named its style from a BEM class.
		expect(
			run(
				checks.repeatedTreatmentIsBlockStyle,
				outcome( {
					...site(
						'"className":"card__media is-style-card__media"} --><figure class="wp-block-image card__media is-style-card__media"> "className":"is-style-card__media"}'
					),
					blockStyles: { 'core/image': [ 'card__media' ] },
				} )
			).pass
		).toBe( true );
		expect(
			run(
				checks.repeatedTreatmentIsBlockStyle,
				outcome(
					site(
						'is-style-card is-style-card {"fontSize":"18px"} {"fontSize":"18px"} {"fontSize":"18px"}'
					)
				)
			).pass
		).toBe( false );
	} );

	test( 'designTokenReachedTheme', () => {
		const vars = { token: 'primary', originalValue: '#000000' };
		const site = ( designMd, palette ) => ( { ...workingSite, designMd, palette } );
		expect(
			run(
				checks.designTokenReachedTheme,
				outcome( site( 'primary: "#2255aa"', [ { color: '#2255AA' } ] ) ),
				vars
			).pass
		).toBe( true );
		expect(
			run(
				checks.designTokenReachedTheme,
				outcome( site( 'primary: "#2255aa"', [ { color: '#000000' } ] ) ),
				vars
			).pass
		).toBe( false );
		expect(
			run(
				checks.designTokenReachedTheme,
				outcome( site( 'primary: "#000000"', [ { color: '#000000' } ] ) ),
				vars
			).pass
		).toBe( false );
	} );
} );

describe( 'routing checks', () => {
	const skill = ( name ) => ( { name: 'Skill', input: { name } } );
	const vars = { skills: [ { name: 'block-content' }, { name: 'imagery' } ] };

	test( 'skillsLoadedFirst', () => {
		const calls = [ skill( 'block-content' ), { name: 'Write', input: {} }, skill( 'imagery' ) ];
		expect(
			run(
				checks.skillsLoadedFirst,
				{ toolCalls: calls, stoppedAt: { toolName: 'Write', index: 1 } },
				vars
			).pass
		).toBe( false );
		expect(
			run(
				checks.skillsLoadedFirst,
				{ toolCalls: [ skill( 'imagery' ), ...calls ], stoppedAt: { toolName: 'Write', index: 2 } },
				vars
			).pass
		).toBe( true );
		expect( run( checks.skillsLoadedFirst, { toolCalls: calls }, vars ).pass ).toBe( true );
	} );

	test( 'skillSaved', () => {
		const save = ( scope ) => ( {
			name: 'save_skill',
			input: { scope, name: 'Lookbook post', description: 'Use it.', instructions: 'Steps.' },
		} );
		const told = reply( 'Saved. Type `/lookbook-post` to use it.' );
		const check = ( result ) => run( checks.skillSaved, result, { scope: 'site' } ).pass;
		expect( check( { toolCalls: [ save( 'site' ) ], ...told } ) ).toBe( true );
		expect( check( { toolCalls: [ save( 'all_sites' ) ], ...told } ) ).toBe( false );
		expect( check( { toolCalls: [ save( 'site' ) ], ...reply( 'Saved.' ) } ) ).toBe( false );
		expect( check( { toolCalls: [ { name: 'Write', input: {} } ], ...told } ) ).toBe( false );
		// The command is made from the name as Studio makes it.
		const punctuated = {
			...save( 'site' ),
			input: { ...save( 'site' ).input, name: 'Lookbook post!' },
		};
		expect( check( { toolCalls: [ punctuated ], ...told } ) ).toBe( true );
	} );
} );

// promptfoo expands a var that is an array of plain values into one test per
// element, so a list a check reads must be a list of objects.
test( 'list vars in the config are lists of objects', () => {
	const config = parse(
		readFileSync( path.join( import.meta.dirname, 'promptfoo.config.yaml' ), 'utf8' )
	);
	const scalarLists = config.tests.flatMap( ( { vars = {} } ) =>
		Object.entries( vars )
			.filter(
				( [ , value ] ) =>
					Array.isArray( value ) && value.some( ( item ) => typeof item !== 'object' )
			)
			.map( ( [ name ] ) => `${ vars.caseId }.${ name }` )
	);
	expect( scalarLists ).toEqual( [] );
} );
