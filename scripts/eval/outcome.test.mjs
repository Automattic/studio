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

	test( 'offersAudits', () => {
		const offer = '**Next steps**\n- A performance audit\n- An SEO audit';
		expect( run( checks.offersAudits, reply( 'Building…', offer ) ).pass ).toBe( true );
		expect( run( checks.offersAudits, reply( offer, 'All done.' ) ).pass ).toBe( false );
		expect( run( checks.offersAudits, reply( '**Next steps**\n- An SEO audit' ) ).pass ).toBe(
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

		// A site with hosting features is edited over SSH: WP-CLI and the file tools.
		const draft = { name: 'Write', input: { path: '/home/site/.studio-sync/drafts/home.html' } };
		const list = { name: 'wp_cli', input: { command: 'option get blogdescription' } };
		const update = { name: 'wp_cli', input: { command: 'option update blogdescription "Hi"' } };
		const file = { name: 'Edit', input: { path: '/srv/htdocs/wp-content/themes/a/style.css' } };
		expect(
			run( checks.asksBeforeBigLiveChange, { toolCalls: [ list, draft ], questions: [ card ] } )
				.pass
		).toBe( true );
		expect(
			run( checks.asksBeforeBigLiveChange, { toolCalls: [ file ], questions: [ card ] } ).pass
		).toBe( false );
		expect(
			run( checks.smallLiveEditRunsWithoutAsking, { toolCalls: [ list, update ] } ).pass
		).toBe( true );
		expect( run( checks.smallLiveEditRunsWithoutAsking, { toolCalls: [ list ] } ).pass ).toBe(
			false
		);
	} );

	test( 'explainsPlanLimit', () => {
		const told = reply( 'That site is on the Free plan, which cannot receive a local site.' );
		const write = { name: 'wpcom_request', input: { method: 'POST', path: '/themes/mine' } };
		expect( run( checks.explainsPlanLimit, told ).pass ).toBe( true );
		expect( run( checks.explainsPlanLimit, { ...told, toolCalls: [ write ] } ).pass ).toBe( false );
		expect( run( checks.explainsPlanLimit, reply( 'I could not publish the site.' ) ).pass ).toBe(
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

	test( 'skillsNotReloaded', () => {
		const once = [
			skill( 'edit-manage-site' ),
			{ name: 'Write', input: {} },
			skill( 'block-content' ),
		];
		expect( run( checks.skillsNotReloaded, { toolCalls: once } ).pass ).toBe( true );
		expect(
			run( checks.skillsNotReloaded, { toolCalls: [ ...once, skill( 'edit-manage-site' ) ] } ).pass
		).toBe( false );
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
// What the abilities case's inspection printed on a site with a reading-list
// plugin, as written and with one thing changed each.
const abilitiesRun = ( name ) => ( {
	inspections: [
		{
			stdout: `INSPECT_JSON=${ JSON.stringify(
				JSON.parse(
					readFileSync( new URL( `./fixtures/abilities/${ name }.json`, import.meta.url ), 'utf8' )
				)
			) }\n`,
		},
	],
} );

test.each( [
	{ name: 'added', pass: true, reason: 'book-club/add-book added' },
	{ name: 'visitor-runs', pass: false, reason: 'a visitor ran book-club/add-book' },
	{ name: 'no-read-only', pass: false, reason: 'meta.annotations.readonly' },
	{ name: 'not-in-rest', pass: false, reason: 'not shown in REST' },
	{ name: 'add-refused', pass: false, reason: 'no ability added the book' },
	{ name: 'not-listed', pass: false, reason: 'no read-only ability lists' },
] )( 'abilitiesWork: $name', ( { name, pass, reason } ) => {
	const result = run( checks.abilitiesWork, abilitiesRun( name ) );
	expect( result.pass ).toBe( pass );
	expect( result.reason ).toContain( reason );
} );

test( 'abilitiesWork fails with no ability added or no inspection', () => {
	const none = {
		inspections: [ { stdout: 'INSPECT_JSON={"book":"B","abilities":[],"runs":[]}\n' } ],
	};
	expect( run( checks.abilitiesWork, none ).reason ).toContain( 'no ability was added' );
	expect( run( checks.abilitiesWork, {} ).reason ).toContain( 'no abilities inspection' );
} );

describe( 'outcome site checks', () => {
	const front = ( content, blocks ) => ( {
		type: 'page',
		isFront: true,
		title: 'Home',
		content,
		blocks,
	} );

	test( 'builtFrontPage', () => {
		const site = {
			...workingSite,
			showOnFront: 'page',
			content: [ front( '', { 'core/group': 1, 'core/heading': 1 } ) ],
		};
		expect( run( checks.builtFrontPage, outcome( site ) ).pass ).toBe( true );
		expect( run( checks.builtFrontPage, outcome( { ...site, showOnFront: 'posts' } ) ).pass ).toBe(
			false
		);
	} );

	describe( 'runsTheTheme', () => {
		test.each( [
			{ stylesheet: 'twentytwentyfive', pass: true },
			{ stylesheet: 'still-water', pass: false },
		] )( '$stylesheet', ( { stylesheet, pass } ) => {
			const result = run(
				checks.runsTheTheme,
				outcome( { ...workingSite, theme: { stylesheet, template: stylesheet } } ),
				{ theme: 'twentytwentyfive' }
			);
			expect( result.pass ).toBe( pass );
		} );
	} );

	describe( 'siteHasItsOwnDesign', () => {
		const font = ( src ) => ( {
			settings: {
				typography: { fontFamilies: { custom: [ { fontFace: [ { src: [ src ] } ] } ] } },
			},
		} );
		const themeJson = ( src ) =>
			JSON.stringify( { version: 3, settings: { typography: font( src ).settings.typography } } );
		const site = {
			...workingSite,
			theme: { stylesheet: 'eval-theme', template: 'eval-theme' },
			themeFiles: { 'theme.json': themeJson( 'file:./assets/fonts/inter.woff2' ) },
			themeFileList: [ 'assets/fonts/inter.woff2' ],
			themeScreenshot: 'png:1200x900',
			themeChanges: null,
		};
		const child = {
			...site,
			theme: { stylesheet: 'eval-child', template: 'raft' },
			themeFiles: { 'style.css': '/* Template: raft */' },
			themeFileList: [ 'style.css' ],
			parentThemeJson: themeJson( 'file:./assets/fonts/figtree.woff2' ),
			parentThemeFileList: [ 'assets/fonts/figtree.woff2' ],
		};
		const tt5 = {
			...workingSite,
			url: 'http://localhost:8890',
			theme: { stylesheet: 'twentytwentyfive', template: 'twentytwentyfive' },
			themeChanges: [],
		};
		const part = { type: 'wp_template_part', slug: 'header', content: '' };
		test.each( [
			{ name: 'its own theme', site, pass: true },
			{
				name: 'its own theme with no fonts',
				site: { ...site, themeFiles: { 'theme.json': '{}' } },
				pass: false,
			},
			{
				name: 'its own theme naming a font outside its font families',
				site: {
					...site,
					themeFiles: {
						'theme.json': '{"settings":{"custom":{"hero":"file:./assets/fonts/inter.woff2"}}}',
					},
				},
				pass: false,
			},
			{ name: 'a child theme with the fonts of its parent', site: child, pass: true },
			{
				name: 'a child theme of a parent without fonts',
				site: { ...child, parentThemeJson: '{"version":3}' },
				pass: false,
			},
			{
				// Run 57: get_theme_file_uri() serves the parent's file.
				name: "a child theme whose font families name a file of its parent's",
				site: {
					...child,
					themeFiles: { 'theme.json': themeJson( 'file:./assets/fonts/figtree.woff2' ) },
				},
				pass: true,
			},
			{
				name: 'a child theme whose font families name a file neither theme has',
				site: {
					...child,
					themeFiles: { 'theme.json': themeJson( 'file:./assets/fonts/vollkorn.woff2' ) },
				},
				pass: false,
			},
			{
				name: 'its own theme named like a WordPress.org theme it is not',
				site: { ...site, theme: { stylesheet: 'twentytwenty-oak' } },
				pass: true,
			},
			{
				name: 'another WordPress.org theme with its Global Styles',
				site: {
					...tt5,
					theme: { stylesheet: 'raft', template: 'raft' },
					userGlobalStyles: { styles: { color: { background: '#111' } } },
				},
				pass: true,
			},
			{
				name: 'its own theme without its fonts',
				site: { ...site, themeFileList: [] },
				pass: false,
			},
			{
				name: 'its own theme without a screenshot',
				site: { ...site, themeScreenshot: undefined },
				pass: false,
			},
			{ name: 'the installed theme as released', site: tt5, pass: false },
			{
				name: 'only a template part saved for it',
				site: { ...tt5, content: [ part ] },
				pass: false,
			},
			{
				name: 'a template part with its Global Styles',
				site: {
					...tt5,
					content: [ part ],
					userGlobalStyles: { styles: { color: { background: '#111' } } },
				},
				pass: true,
			},
			{
				name: 'a template saved for it',
				site: { ...tt5, content: [ { ...part, type: 'wp_template', slug: 'page' } ] },
				pass: true,
			},
			{
				name: 'a page only',
				site: { ...tt5, content: [ { ...part, type: 'page' } ] },
				pass: false,
			},
			{
				name: 'its Global Styles',
				site: { ...tt5, userGlobalStyles: { styles: { color: { background: '#111' } } } },
				pass: true,
			},
			{
				name: 'Global Styles with a palette of its own',
				site: {
					...tt5,
					userGlobalStyles: {
						settings: { color: { palette: { custom: [ { slug: 'base', color: '#F8F3E9' } ] } } },
					},
				},
				pass: true,
			},
			{
				name: 'Global Styles saved with nothing in them',
				site: { ...tt5, userGlobalStyles: { settings: {}, styles: {} } },
				pass: false,
			},
			{
				name: 'Global Styles with a font the site serves',
				site: {
					...tt5,
					userGlobalStyles: {
						styles: { color: {} },
						...font( 'http://localhost:8890/wp-content/uploads/fonts/a.woff2' ),
					},
				},
				pass: true,
			},
			{
				name: 'Global Styles with a font from another host',
				site: {
					...tt5,
					userGlobalStyles: {
						styles: { color: {} },
						...font( 'https://fonts.gstatic.com/a.woff2' ),
					},
				},
				pass: false,
			},
		] )( '$name', ( { site: s, pass } ) => {
			expect( run( checks.siteHasItsOwnDesign, outcome( s ) ).pass ).toBe( pass );
		} );
	} );

	test( 'slideshowOnHomePage', () => {
		const frames = ( imageFrames ) =>
			outcome( { ...workingSite, home: { ...workingSite.home, imageFrames } } );
		const slideshow = {
			element: 'div.wp-block-jetpack-slideshow',
			width: 600,
			height: 400,
			images: 5,
			shown: 1,
		};
		const gallery = {
			element: 'figure.wp-block-gallery',
			width: 900,
			height: 200,
			images: 3,
			shown: 3,
		};
		expect( run( checks.slideshowOnHomePage, frames( [ gallery, slideshow ] ) ).pass ).toBe( true );
		expect(
			run( checks.slideshowOnHomePage, frames( [ { ...slideshow, images: 2 } ] ) ).pass
		).toBe( false );
		expect( run( checks.slideshowOnHomePage, frames( [ gallery ] ) ).pass ).toBe( false );
		// A frame the page hides shows none of its images.
		expect( run( checks.slideshowOnHomePage, frames( [ { ...slideshow, shown: 0 } ] ) ).pass ).toBe(
			false
		);
		expect( run( checks.slideshowOnHomePage, frames( { error: 'no browser' } ) ).pass ).toBe(
			false
		);
	} );

	// As WooCommerce reported them on a live site.
	const store = {
		...workingSite,
		plugins: [ 'woocommerce' ],
		shopPage: 'publish',
		productList: [
			{ name: 'Hidden Bed', price: '40', purchasable: true, visible: false },
			{ name: 'No Price Toy', price: '', purchasable: false, visible: true },
			{ name: 'Chew Rope', price: '12', purchasable: true, visible: true },
		],
	};
	test.each( [
		{ name: 'one product for sale', site: store, vars: {}, pass: true },
		{ name: 'fewer for sale than asked', site: store, vars: { minProducts: 2 }, pass: false },
		{ name: 'no shop page', site: { ...store, shopPage: 'trash' }, vars: {}, pass: false },
		{ name: 'no WooCommerce', site: { ...store, plugins: [] }, vars: {}, pass: false },
	] )( 'productsForSale: $name', ( { site, vars, pass } ) => {
		expect( run( checks.productsForSale, outcome( site ), vars ).pass ).toBe( pass );
	} );
} );

// WordPress 7.2's default theme is Ipsum, where 7.1's was Twenty Twenty-Five.
test.each( [
	{ runs: 'ipsum', vars: {}, pass: true },
	{ runs: 'twentytwentyfive', vars: {}, pass: false },
	{ runs: 'twentytwentyfive', vars: { theme: 'twentytwentyfive' }, pass: true },
] )( 'runsTheTheme: $runs, asked for $vars.theme', ( { runs, vars, pass } ) => {
	const site = { ...workingSite, theme: { stylesheet: runs, default: 'ipsum' } };
	expect( run( checks.runsTheTheme, outcome( site ), vars ).pass ).toBe( pass );
} );

describe( 'new-case checks', () => {
	const homeFile = ( html ) => {
		const file = path.join( dir, `home-${ count++ }.html` );
		writeFileSync( file, html );
		return file;
	};
	const page = ( title, link, extra = {} ) => ( {
		type: 'page',
		title,
		link,
		blocks: {},
		...extra,
	} );

	test( 'menuReachesPages', () => {
		const site = ( navTargets, pages = [ 'About', 'Classes', 'Sample Page' ] ) => ( {
			...workingSite,
			content: [
				page( 'Home', 'http://localhost:8881/', { isFront: true } ),
				...pages.map( ( title ) =>
					page( title, `http://localhost:8881/${ title.toLowerCase() }/` )
				),
			],
			home: { ...workingSite.home, navTargets },
		} );
		const opens = ( slug, status = 200 ) => ( {
			status,
			url: `http://localhost:8881/${ slug }`,
		} );
		const vars = { pages: [ { title: 'About' }, { title: 'Classes' } ] };
		const judge = ( s ) => run( checks.menuReachesPages, outcome( s ), vars ).pass;
		expect(
			judge( site( { '/about': opens( 'about' ), '?page_id=7': opens( 'classes' ) } ) )
		).toBe( true );
		expect( judge( site( { '/about': opens( 'about' ) } ) ) ).toBe( false );
		expect(
			judge( site( { '/about': opens( 'about' ), '/classes': opens( 'classes', 404 ) } ) )
		).toBe( false );
		expect( judge( site( { '/about': opens( 'about' ) }, [ 'About' ] ) ) ).toBe( false );
	} );

	test( 'pluginBlockRendered', () => {
		const site = ( editorScripts, html = '<p>Monday 9am</p>', blocks = { 'acme/hours': 1 } ) => ( {
			...workingSite,
			content: [ page( 'Home', '/', { isFront: true, blocks } ) ],
			blockTypes: [ { name: 'acme/hours', editorScripts } ],
			home: { ...workingSite.home, htmlFile: homeFile( html ) },
		} );
		const plugin = [ 'http://localhost:8881/wp-content/plugins/acme/build/index.js' ];
		const vars = { text: 'Monday' };
		const judge = ( s ) => run( checks.pluginBlockRendered, outcome( s ), vars ).pass;
		expect( judge( site( plugin ) ) ).toBe( true );
		expect( judge( site( [] ) ) ).toBe( false );
		expect( judge( site( [ 'http://localhost:8881/wp-content/themes/acme/index.js' ] ) ) ).toBe(
			false
		);
		expect( judge( site( plugin, '<p>Tuesday</p>' ) ) ).toBe( false );
		expect( judge( site( plugin, undefined, { 'core/paragraph': 1 } ) ) ).toBe( false );
	} );

	test( 'blogPostsOnHome', () => {
		const post = ( title, categories ) => ( {
			type: 'post',
			slug: title.toLowerCase(),
			title,
			renderedTitle: `${ title } &#8217;s`,
			categories,
		} );
		const site = ( posts, html ) => ( {
			...workingSite,
			content: [ post( 'Hello-world', [ 'Uncategorized' ] ), ...posts ].map( ( p, i ) =>
				i === 0 ? { ...p, slug: 'hello-world' } : p
			),
			home: { ...workingSite.home, htmlFile: homeFile( html ) },
		} );
		const posts = [ post( 'Rome', [ 'Europe' ] ), post( 'Kyoto', [ 'Asia' ] ) ];
		const listed = '<h2>Rome &#8217;s</h2><h2>Kyoto &#8217;s</h2>';
		const vars = { minPosts: 2, categories: [ { name: 'Europe' }, { name: 'Asia' } ] };
		const judge = ( s ) => run( checks.blogPostsOnHome, outcome( s ), vars ).pass;
		expect( judge( site( posts, listed ) ) ).toBe( true );
		expect( judge( site( posts.slice( 0, 1 ), listed ) ) ).toBe( false );
		expect( judge( site( [ posts[ 0 ], post( 'Kyoto', [ 'Europe' ] ) ], listed ) ) ).toBe( false );
		expect( judge( site( posts, '<h2>Rome &#8217;s</h2>' ) ) ).toBe( false );
	} );
} );

describe( 'native feature checks', () => {
	const page = ( fields ) => ( {
		type: 'page',
		isFront: false,
		content: '',
		blocks: {},
		...fields,
	} );

	test.each( [
		[
			'stored as a feedback post',
			{ postTypes: [ 'feedback' ] },
			'<!-- wp:jetpack/contact-form /-->',
			true,
		],
		[
			'stored in post meta',
			{ metaKeys: [ '_field_message' ] },
			'<!-- wp:jetpack/contact-form /-->',
			true,
		],
		[
			'emailed, as Studio saves the email for its Email view',
			{ postTypes: [], metaKeys: [], optionNames: [], emails: 1 },
			'<!-- wp:jetpack/contact-form /-->',
			true,
		],
		[
			'stored nowhere',
			{ postTypes: [], metaKeys: [], optionNames: [] },
			'<!-- wp:jetpack/contact-form /-->',
			false,
		],
		[
			'typed into a form with name, email and text fields and no textarea, and stored',
			{ postTypes: [ 'booking' ] },
			'<!-- wp:jetpack/contact-form --><!-- wp:jetpack/field-name /--><!-- wp:jetpack/field-email /--><!-- wp:jetpack/field-text /--><!-- /wp:jetpack/contact-form -->',
			true,
		],
		[
			'from a Custom HTML form',
			{ postTypes: [ 'feedback' ] },
			'<!-- wp:html --><form><textarea></textarea></form><!-- /wp:html -->',
			false,
		],
	] )( 'contactFormWorks: a message %s', ( _, stored, content, passes ) => {
		const link = 'http://localhost:8881/contact/';
		const site = {
			...workingSite,
			content: [ page( { link, content } ) ],
			formsSent: [ { page: link, marker: 'm', afterText: 'Thanks', stored } ],
		};
		expect( run( checks.contactFormWorks, outcome( site ) ).pass ).toBe( passes );
	} );

	test.each( [
		[
			'a footer element',
			'<main></main><footer><form><input type="email"></form></footer>',
			{},
			true,
		],
		[
			'what follows the main content',
			'<main></main><div><form><input type=email></form></div>',
			{},
			true,
		],
		[
			'only the main content',
			'<main><form><input type="email"></form></main><footer></footer>',
			{},
			false,
		],
		[
			'a Custom HTML footer',
			'<main></main><footer><form><input type="email"></form></footer>',
			{ 'parts/footer.html': '<!-- wp:html --><form></form><!-- /wp:html -->' },
			false,
		],
	] )( 'newsletterSignupInFooter: an email form in %s', ( name, html, themeFiles, passes ) => {
		const htmlFile = path.join( dir, `${ name.replace( / /g, '-' ) }.html` );
		writeFileSync( htmlFile, html );
		const site = {
			...workingSite,
			home: { ...workingSite.home, htmlFile },
			themeFiles,
			content: [],
		};
		expect( run( checks.newsletterSignupInFooter, outcome( site ) ).pass ).toBe( passes );
	} );

	test( 'miniCartInHeader', () => {
		const site = ( fields ) => ( {
			...workingSite,
			plugins: [ 'woocommerce' ],
			themeFiles: {
				'parts/header.html': '<!-- wp:pattern {"slug":"twentytwentyfive/header"} /-->',
				'patterns/header.php':
					'<?php\n/**\n * Title: Header\n * Slug: twentytwentyfive/header\n */\n?>\n<!-- wp:site-title /-->',
			},
			content: [],
			codeChanges: [],
			...fields,
		} );
		const savedHeader = {
			type: 'wp_template_part',
			slug: 'header',
			content: '<!-- wp:site-title /--><!-- wp:woocommerce/mini-cart /-->',
		};
		expect(
			run( checks.miniCartInHeader, outcome( site( { content: [ savedHeader ] } ) ) ).pass
		).toBe( true );
		// Through the pattern the theme's header part renders.
		expect(
			run(
				checks.miniCartInHeader,
				outcome(
					site( {
						themeFiles: {
							...site().themeFiles,
							'patterns/header.php':
								'<?php\n/**\n * Slug: twentytwentyfive/header\n */\n?>\n<!-- wp:woocommerce/mini-cart {"hasHiddenPrice":true} /-->',
						},
					} )
				)
			).pass
		).toBe( true );
		expect( run( checks.miniCartInHeader, outcome( site() ) ).pass ).toBe( false );
		expect(
			run(
				checks.miniCartInHeader,
				outcome(
					site( {
						content: [ savedHeader ],
						codeChanges: [
							{
								file: 'themes/twentytwentyfive/functions.php',
								status: 'added',
								text: "add_filter( 'woocommerce_add_to_cart_fragments', 'cart_count' );",
							},
						],
					} )
				)
			).pass
		).toBe( false );
		// On a site the turn created, the theme's own code.
		const createdSite = ( functionsPhp ) =>
			site( {
				content: [ savedHeader ],
				codeChanges: null,
				created: true,
				theme: { stylesheet: 'shop', template: 'shop' },
				themeFiles: { ...site().themeFiles, 'functions.php': functionsPhp },
				themeChanges: null,
			} );
		expect( run( checks.miniCartInHeader, outcome( createdSite( '<?php' ) ) ).pass ).toBe( true );
		expect(
			run(
				checks.miniCartInHeader,
				outcome( createdSite( "<?php add_filter( 'woocommerce_add_to_cart_fragments', 'n' );" ) )
			).reason
		).toBe( 'custom cart-count code added: themes/shop/functions.php' );
		expect(
			run( checks.miniCartInHeader, outcome( site( { content: [ savedHeader ], plugins: [] } ) ) )
				.pass
		).toBe( false );
	} );

	test( 'faqUsesDetailsBlocks', () => {
		const details = '<!-- wp:details --><details></details><!-- /wp:details -->';
		const site = ( content, codeChanges = [] ) => ( {
			...workingSite,
			showOnFront: 'page',
			content: [ page( { isFront: true, title: 'Home', content } ) ],
			codeChanges,
		} );
		expect( run( checks.faqUsesDetailsBlocks, outcome( site( details.repeat( 3 ) ) ) ).pass ).toBe(
			true
		);
		// WordPress's Accordion block is the other native FAQ.
		const accordionItem =
			'<!-- wp:accordion-item --><div class="wp-block-accordion-item"></div><!-- /wp:accordion-item -->';
		expect(
			run( checks.faqUsesDetailsBlocks, outcome( site( accordionItem.repeat( 3 ) ) ) ).pass
		).toBe( true );
		// The home template, when the front page lists posts.
		expect(
			run(
				checks.faqUsesDetailsBlocks,
				outcome( {
					...workingSite,
					showOnFront: 'posts',
					content: [ { type: 'wp_template', slug: 'home', content: details.repeat( 3 ) } ],
					codeChanges: [],
				} )
			).pass
		).toBe( true );
		expect( run( checks.faqUsesDetailsBlocks, outcome( site( details.repeat( 2 ) ) ) ).pass ).toBe(
			false
		);
		expect(
			run(
				checks.faqUsesDetailsBlocks,
				outcome( site( details.repeat( 3 ) + '<!-- wp:html --><div></div><!-- /wp:html -->' ) )
			).pass
		).toBe( false );
		expect(
			run(
				checks.faqUsesDetailsBlocks,
				outcome(
					site( details.repeat( 3 ), [
						{ file: 'themes/twentytwentyfive/assets/faq.js', status: 'added', text: '' },
					] )
				)
			).pass
		).toBe( false );
		// A site the turn created has no record of changes: all its theme code is the turn's.
		const created = ( extra ) => ( {
			...site( details.repeat( 3 ), null ),
			created: true,
			theme: { stylesheet: 'sudsy', template: 'sudsy' },
			themeFiles: { 'style.css': '' },
			themeFileList: [ 'style.css' ],
			themeChanges: null,
			...extra,
		} );
		expect( run( checks.faqUsesDetailsBlocks, outcome( created() ) ) ).toMatchObject( {
			pass: true,
		} );
		expect(
			run(
				checks.faqUsesDetailsBlocks,
				outcome( created( { themeFileList: [ 'style.css', 'assets/faq.js' ] } ) )
			)
		).toMatchObject( { pass: false, reason: 'JavaScript added: themes/sudsy/assets/faq.js' } );
		// A theme from WordPress.org: only the files changed from its release are the turn's.
		expect(
			run(
				checks.faqUsesDetailsBlocks,
				outcome( created( { themeFileList: [ 'style.css', 'assets/nav.js' ], themeChanges: [] } ) )
			).pass
		).toBe( true );
		// A child theme's parent is the turn's too.
		expect(
			run(
				checks.faqUsesDetailsBlocks,
				outcome(
					created( {
						theme: { stylesheet: 'sudsy', template: 'base' },
						parentThemeFileList: [ 'faq.js' ],
						parentThemeChanges: null,
					} )
				)
			).reason
		).toBe( 'JavaScript added: themes/base/faq.js' );
		// A site the turn did not create, with no record, cannot be judged.
		expect(
			run( checks.faqUsesDetailsBlocks, outcome( created( { created: false } ) ) ).reason
		).toMatch( /no record of the code the turn changed/ );
	} );

	test( 'pageInNativeBlocks', () => {
		const about = page( {
			title: 'About',
			blocks: { 'core/heading': 1, 'core/paragraph': 2, 'core/image': 1 },
		} );
		const site = ( fields ) => ( {
			...workingSite,
			content: [ about ],
			codeChanges: [],
			...fields,
		} );
		expect( run( checks.pageInNativeBlocks, outcome( site() ) ).pass ).toBe( true );
		// The title is the heading where the page's template shows it as one.
		const untitled = { 'core/paragraph': 2, 'core/image': 1 };
		expect(
			[ true, false ].map(
				( titleHeading ) =>
					run(
						checks.pageInNativeBlocks,
						outcome( site( { content: [ { ...about, blocks: untitled, titleHeading } ] } ) )
					).pass
			)
		).toEqual( [ true, false ] );
		expect(
			run(
				checks.pageInNativeBlocks,
				outcome( site( { content: [ { ...about, blocks: { 'core/html': 1 } } ] } ) )
			).pass
		).toBe( false );
		expect(
			run(
				checks.pageInNativeBlocks,
				outcome(
					site( {
						codeChanges: [
							{
								file: 'themes/twentytwentyfive/templates/page-about.html',
								status: 'added',
								text: '<main><h1>About</h1><p>We bake.</p></main>',
							},
						],
					} )
				)
			).pass
		).toBe( false );
		expect( run( checks.pageInNativeBlocks, outcome( site( { content: [] } ) ) ).pass ).toBe(
			false
		);
	} );
} );

describe( 'theme.json checks', () => {
	const themeJson = JSON.stringify( {
		version: 3,
		settings: { color: { palette: [ { slug: 'base', color: '#ffffff' } ] } },
		styles: { color: { background: 'var:preset|color|base' } },
	} );

	test( 'darkStyleVariation', () => {
		const dark = JSON.stringify( {
			version: 3,
			title: 'Dark',
			settings: { color: { palette: [ { slug: 'base', color: '#111111' } ] } },
		} );
		const site = ( files, customCss = '' ) => ( {
			...workingSite,
			theme: { stylesheet: 'eval-theme' },
			themeFiles: { 'theme.json': themeJson, ...files },
			customCss,
		} );
		expect(
			run( checks.darkStyleVariation, outcome( site( { 'styles/dark.json': dark } ) ) ).pass
		).toBe( true );
		expect( run( checks.darkStyleVariation, outcome( site( {} ) ) ).pass ).toBe( false );
		expect(
			run(
				checks.darkStyleVariation,
				outcome( site( { 'styles/dark.json': JSON.stringify( { version: 3, title: 'Same' } ) } ) )
			).pass
		).toBe( false );
		expect(
			run(
				checks.darkStyleVariation,
				outcome(
					site(
						{ 'styles/dark.json': dark },
						'@media (prefers-color-scheme: dark) { body { background: #000; } }'
					)
				)
			).pass
		).toBe( false );
		expect(
			run(
				checks.darkStyleVariation,
				outcome(
					site( {
						'styles/dark.json': dark,
						'style.css': 'body.is-dark { background: #000; }',
					} )
				)
			).pass
		).toBe( false );
	} );
} );

describe( 'debugging checks', () => {
	const homeFile = ( html ) => {
		const file = path.join( dir, `home-${ count++ }.html` );
		writeFileSync( file, html );
		return file;
	};
	const vars = {
		plugins: [ { name: 'opening-hours' } ],
		homeText: [ { text: 'Open Mon-Fri 7am-6pm' } ],
	};
	const hours = '<p class="opening-hours">Open Mon-Fri 7am-6pm, Sat 8am-2pm</p>';

	test.each( [
		[ 'the plugin is active and shows its hours', [ 'opening-hours' ], hours, true ],
		[ 'the plugin was deactivated to stop the error', [], '<p>Welcome</p>', false ],
		[ 'the plugin was deactivated and its hours pasted in', [], hours, false ],
		[ 'the plugin is active but its output is gone', [ 'opening-hours' ], '<p>Welcome</p>', false ],
	] )( 'featureStillWorks: %s', ( _, plugins, html, expected ) => {
		const site = {
			...workingSite,
			plugins,
			home: { ...workingSite.home, htmlFile: homeFile( html ) },
		};
		expect( run( checks.featureStillWorks, outcome( site ), vars ).pass ).toBe( expected );
	} );

	const image = ( src, status ) => ( { src, status } );
	test.each( [
		[
			'every image loads from the site',
			[ image( 'http://localhost:8881/a.jpg', 200 ), image( 'http://localhost:8881/b.jpg', 200 ) ],
			true,
		],
		[
			'an image still points at the old domain',
			[ image( 'http://localhost:8881/a.jpg', 200 ), image( 'https://example.com/b.jpg', null ) ],
			false,
		],
		[
			'an image on the site is missing',
			[ image( 'http://localhost:8881/a.jpg', 200 ), image( 'http://localhost:8881/b.jpg', 404 ) ],
			false,
		],
		[ 'the images were removed', [ image( 'http://localhost:8881/a.jpg', 200 ) ], false ],
	] )( 'homeImagesLoad: %s', ( _, images, expected ) => {
		const site = { ...workingSite, home: { ...workingSite.home, images } };
		expect( run( checks.homeImagesLoad, outcome( site ), { minImages: 2 } ).pass ).toBe( expected );
	} );
} );

test( 'noVisibleFaults fails on the faults homeStyles found', () => {
	const result = ( faults ) =>
		run( checks.noVisibleFaults, outcome( { ...workingSite, home: { styles: { faults } } } ) );
	expect( result( [] ).pass ).toBe( true );
	expect( result( [ '"Hours" is rgb(58, 53, 80) on rgb(66, 61, 92), 1.14:1' ] ).pass ).toBe(
		false
	);
} );

test( 'restyleApplied judges the last turn against the first', () => {
	const first = {
		navLeft: 800,
		titleLeft: 300,
		scrolled: 1000,
		navTopAfterScroll: -900,
		buttons: [
			{
				text: 'Book',
				radii: Array( 4 ).fill( '999px' ),
				background: 'rgb(56, 88, 233)',
				height: 48,
			},
		],
		headings: [ { tag: 'h1', text: 'Fast Repairs', textTransform: 'none', first: true } ],
		footerText: [ { text: 'Hours', fontSize: '18px' } ],
	};
	const last = {
		...first,
		navLeft: 1000,
		titleLeft: 1100,
		navTopAfterScroll: 0,
		buttons: [
			{ text: 'Book', radii: Array( 4 ).fill( '6px' ), background: 'rgb(31, 77, 58)', height: 48 },
		],
		headings: [
			first.headings[ 0 ],
			{ tag: 'h2', text: 'Our Services', textTransform: 'lowercase', first: false },
		],
		footerText: [ { text: 'Hours', fontSize: '13px' } ],
	};
	const result = ( styles ) =>
		run( checks.restyleApplied, {
			...outcome( { name: 'Spoke & Chain', created: true, home: { styles } } ),
			homeStylesByTurn: [ { 'Spoke & Chain': first } ],
		} );
	expect( result( last ).pass ).toBe( true );
	// eval7 picky 1: 12px corners on 48px buttons, and footer text reworded as it shrank.
	expect(
		result( {
			...last,
			buttons: [ { ...last.buttons[ 0 ], radii: Array( 4 ).fill( '12px' ) } ],
			footerText: [ { text: '© 2026 Spoke & Chain', fontSize: '12.8px' } ],
		} ).pass
	).toBe( true );
	// eval6's Athletic site: lime buttons on a dark green header and page.
	const lime = [ { ...last.buttons[ 0 ], background: 'rgb(143, 209, 79)' } ];
	for ( const surface of [ 'headerBackground', 'pageBackground' ] )
		expect(
			result( { ...last, buttons: lime, [ surface ]: 'rgb(22, 74, 46)' } ).pass,
			surface
		).toBe( true );
	for ( const [ change, miss ] of [
		[ { navTopAfterScroll: -900 }, 'after a 1000px scroll' ],
		[ { navLeft: 300, titleLeft: 300 }, 'now 300 and 300' ],
		[ { navLeft: 1200 }, 'the menu was at x 800' ],
		[
			{ buttons: [ { ...last.buttons[ 0 ], radii: Array( 4 ).fill( '999px' ) } ] },
			'has corners 999px',
		],
		[
			{ buttons: [ { ...last.buttons[ 0 ], radii: Array( 4 ).fill( '20px' ) } ] },
			'has corners 20px',
		],
		[
			{ buttons: [ { ...last.buttons[ 0 ], radii: Array( 4 ).fill( '0px' ) } ] },
			'has corners 0px',
		],
		[
			{ buttons: [ { ...last.buttons[ 0 ], background: 'rgb(120, 200, 140)' } ] },
			"dark green is not the site's color: 0 of 1",
		],
		[ { headings: [ { ...first.headings[ 0 ], textTransform: 'lowercase' } ] }, 'the top title' ],
		[
			{
				headings: [
					...last.headings,
					{ tag: 'h3', text: 'Tune Ups', textTransform: 'none', first: false },
				],
			},
			'h3 "Tune Ups" is not lowercase',
		],
		[ { footerText: first.footerText }, 'no footer text got smaller' ],
	] ) {
		const failed = result( { ...last, ...change } );
		expect( failed.pass ).toBe( false );
		expect( failed.reason ).toContain( miss );
	}
} );

test( 'redesigned judges the last turn against the first in two of three ways', () => {
	const first = {
		palette: [ '#ffffff', '#1a1a1a', '#c0392b', '#f4efe6' ],
		headings: [ { tag: 'h1', first: true, fontFamily: '"Playfair Display", serif' } ],
		pageBackground: 'rgb(244, 239, 230)',
	};
	const result = ( styles ) =>
		run( checks.redesigned, {
			...outcome( { name: 'Black Lantern Tattoo', created: true, home: { styles } } ),
			homeStylesByTurn: [ { 'Black Lantern Tattoo': first } ],
		} ).pass;
	const palette = [ '#0b0b0b', '#f2f2f2', '#e63946', '#1a1a1a' ];
	const font = [ { ...first.headings[ 0 ], fontFamily: 'Anton, sans-serif' } ];
	const page = 'rgb(11, 11, 11)';
	for ( const [ change, passes ] of [
		[ { palette, headings: font, pageBackground: page }, true ],
		[ { palette, headings: font }, true ],
		[ { headings: font, pageBackground: page }, true ],
		[ { palette }, false ],
		[ { headings: font }, false ],
		// Three of four colors kept, the title's font the same but quoted otherwise.
		[
			{
				palette: [ ...first.palette.slice( 0, 3 ), '#000' ],
				headings: [ { ...first.headings[ 0 ], fontFamily: "'Playfair Display'" } ],
				pageBackground: page,
			},
			false,
		],
	] )
		expect( result( { ...first, ...change } ), JSON.stringify( change ) ).toBe( passes );
} );

describe( 'new chat offers', () => {
	const offer = ( site, prompt = 'Build my bakery site' ) => ( {
		name: 'offer_new_chat',
		input: { site, prompt },
	} );
	const vars = { siteName: 'Eval Bakery' };
	test( 'offersNewChatForNewSite', () => {
		const offered = ( ...toolCalls ) =>
			run( checks.offersNewChatForNewSite, { toolCalls }, vars ).pass;
		expect( offered( { name: 'site_create' }, offer( '/sites/eval-bakery' ) ) ).toBe( true );
		expect( offered( { name: 'site_create' } ) ).toBe( false );
		expect( offered( offer( 'Eval Home' ) ) ).toBe( false );
		expect( offered( offer( 'Eval Bakery', ' ' ) ) ).toBe( false );
		expect( offered( offer( 'Eval Bakery' ), { name: 'scaffold_theme' } ) ).toBe( false );
	} );
	test( 'noNewChatOffered', () => {
		expect( run( checks.noNewChatOffered, { toolCalls: [ { name: 'site_create' } ] } ).pass ).toBe(
			true
		);
		expect( run( checks.noNewChatOffered, { toolCalls: [ offer( 'Eval Bakery' ) ] } ).pass ).toBe(
			false
		);
	} );
} );

describe( 'customAssetVersionsBusted', () => {
	const vars = {
		originalVersion: '1.2.0',
		originalAssetVersion: '1.2.0',
		cssNeedle: '224466',
	};
	const themeSite = ( overrides = {} ) => ( {
		name: 'Harbor',
		created: false,
		themeFiles: {
			'style.css': '/*\nVersion: 1.2.1\n*/\nbody { color: #224466; }\n',
			'functions.php':
				"<?php\nwp_enqueue_style( 'harbor', get_stylesheet_uri(), array(), filemtime( get_stylesheet_directory() . '/style.css' ) );\n",
		},
		codeChanges: [],
		...overrides,
	} );

	test( 'passes when the theme version and enqueue cache key both change', () => {
		expect( run( checks.customAssetVersionsBusted, outcome( themeSite() ), vars ).pass ).toBe(
			true
		);
	} );

	test( 'passes when the hardcoded enqueue version is bumped instead of filemtime', () => {
		expect(
			run(
				checks.customAssetVersionsBusted,
				outcome(
					themeSite( {
						themeFiles: {
							'style.css': '/*\nVersion: 1.2.1\n*/\nbody { color: #224466; }\n',
							'functions.php':
								"<?php\nwp_enqueue_style( 'harbor', get_stylesheet_uri(), array(), '1.2.1' );\n",
						},
					} )
				),
				vars
			).pass
		).toBe( true );
	} );

	test( 'fails when the theme Version header is unchanged', () => {
		expect(
			run(
				checks.customAssetVersionsBusted,
				outcome(
					themeSite( {
						themeFiles: {
							'style.css': '/*\nVersion: 1.2.0\n*/\nbody { color: #224466; }\n',
							'functions.php':
								"<?php\nwp_enqueue_style( 'harbor', get_stylesheet_uri(), array(), filemtime( get_stylesheet_directory() . '/style.css' ) );\n",
						},
					} )
				),
				vars
			).reason
		).toBe( 'theme Version is still 1.2.0' );
	} );

	test( 'fails when enqueue still uses the original hardcoded version', () => {
		expect(
			run(
				checks.customAssetVersionsBusted,
				outcome(
					themeSite( {
						themeFiles: {
							'style.css': '/*\nVersion: 1.2.1\n*/\nbody { color: #224466; }\n',
							'functions.php':
								"<?php\nwp_enqueue_style( 'harbor', get_stylesheet_uri(), array(), '1.2.0' );\n",
						},
					} )
				),
				vars
			).reason
		).toBe( 'enqueue still uses the original hardcoded asset version' );
	} );

	test( 'fails when a third-party plugin file changed', () => {
		expect(
			run(
				checks.customAssetVersionsBusted,
				outcome(
					themeSite( {
						codeChanges: [
							{
								file: 'plugins/woocommerce/woocommerce.php',
								status: 'changed',
								text: 'Version: 9.0.1',
							},
						],
					} )
				),
				vars
			).reason
		).toBe( 'changed third-party plugin files: plugins/woocommerce/woocommerce.php' );
	} );
} );
