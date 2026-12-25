import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import {
	storePresetValues,
	validateBlocks,
	type ValidationReport,
} from '@studio/agent/node/block-editor';
import { postContentChanges } from '@studio/agent/node/post-content-check';
import { SiteChanges } from '@studio/agent/node/site-changes';
import { createSite, postSaves } from '@studio/agent/node/tests/fixtures/wordpress-site';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeTheme, liveHost, liveSite } from 'cli/ai/tests/live-host';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import type { HostSite, StudioAgentHost } from '@studio/agent/node';

vi.mock( '@studio/agent/node/block-editor', async () => {
	const { blockNames, BLOCK_DELIMITER, dropCommentsBetweenBlocks } = await vi.importActual<
		typeof import('@studio/agent/node/block-editor')
	>( '@studio/agent/node/block-editor' );
	return {
		validateBlocks: vi.fn(),
		storePresetValues: vi.fn( async ( content: string ) => ( {
			content,
			colors: [],
			fontSizes: [],
			spacingSizes: [],
		} ) ),
		bindNavigationLinks: vi.fn( async ( content: string ) => ( { content, links: [] } ) ),
		insertedTemplates: vi.fn( async () => [] ),
		blocksSavingElements: vi.fn( async () => [] ),
		blockNames,
		BLOCK_DELIMITER,
		dropCommentsBetweenBlocks,
	};
} );
// WP-CLI saves the file the PHP names to the post it names, as wp_update_post() would.
vi.mock( 'cli/lib/run-wp-cli-command', () => ( { runWpCliCommand: vi.fn() } ) );
// WP-CLI as Studio runs it, for the PHP the editor's save does not run.
const realWpCli = async ( ...args: Parameters< typeof runWpCliCommand > ) =>
	(
		await vi.importActual< typeof import('cli/lib/run-wp-cli-command') >(
			'cli/lib/run-wp-cli-command'
		)
	).runWpCliCommand( ...args );

// A real WordPress install, when one is given.
const WORDPRESS = process.env.STUDIO_TEST_WORDPRESS;
vi.mock( '@studio/agent/node/theme-presets', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/agent/node/theme-presets') >() ),
	themePresets: vi.fn( async () => ( { colors: [ [ 'accent-3', '#503AA8' ] ] } ) ),
} ) );

const PARAGRAPH = '<!-- wp:paragraph -->\n<p>Hello</p>\n<!-- /wp:paragraph -->';
const UNWRAPPED_GROUP = '<!-- wp:group -->\n<p>Hello</p>\n<!-- /wp:group -->';
const WRAPPED_GROUP =
	'<!-- wp:group -->\n<div class="wp-block-group"><p>Hello</p></div>\n<!-- /wp:group -->';
const HTML_ONLY = '<!-- wp:html -->\n<div class="hero"><h1>Hello</h1></div>\n<!-- /wp:html -->';

const valid: ValidationReport = { totalBlocks: 1, validBlocks: 1, invalidBlocks: 0, results: [] };
const losslessFix: ValidationReport = {
	totalBlocks: 1,
	validBlocks: 0,
	invalidBlocks: 1,
	results: [
		{ blockName: 'core/group', isValid: false, issues: [ 'mismatch' ], originalContent: '' },
	],
	proposedFix: { fixedContent: WRAPPED_GROUP, report: valid, losses: [] },
};

let fixture: ReturnType< typeof createSite >;
let site: HostSite;
let host: StudioAgentHost;

beforeEach( () => {
	fixture = createSite();
	fixture.save( 9, 'page', 'home', PARAGRAPH );
	site = liveSite( fixture.root, 'Bakery', '1' );
	host = liveHost( site );
	vi.mocked( validateBlocks ).mockReset().mockResolvedValue( valid );
	saves( true );
} );

// WP-CLI runs `wp eval` with the PHP Studio passes, saving the file it names
// to the post it names, or failing.
function saves( works: boolean ) {
	vi.mocked( runWpCliCommand )
		.mockReset()
		.mockImplementation( async ( _site, args, options ) => {
			const posts = postSaves( args );
			if ( ! posts.length ) {
				return realWpCli( _site, args, options );
			}
			expect( args.at( -1 ) ).toContain( 'kses_remove_filters();' );
			if ( works ) {
				posts.forEach( ( { id, file } ) => fixture.edit( id, readFileSync( file, 'utf8' ) ) );
			}
			return {
				response: { exitCode: Promise.resolve( works ? 0 : 1 ) },
				[ Symbol.asyncDispose ]: async () => {},
			} as unknown as Awaited< ReturnType< typeof runWpCliCommand > >;
		} );
}

afterEach( () => rmSync( fixture.root, { recursive: true, force: true } ) );

const checkPosts = () =>
	new SiteChanges( host, undefined, async () => [ site ], [ postContentChanges ] );

describe( 'post content changes', () => {
	it.each( [
		{ name: 'an unchanged site', change: () => {}, reported: [] },
		{
			name: 'an edited page',
			change: () => fixture.edit( 9, PARAGRAPH + PARAGRAPH ),
			reported: [ 'Block validation: Bakery page 9 "": 1/1 blocks valid' ],
		},
		{
			name: 'an equal-length edit within the same second',
			change: () => fixture.edit( 9, PARAGRAPH.replace( 'Hello', 'World' ), '2026-10-22 00:00:00' ),
			reported: [ 'Block validation: Bakery page 9 "": 1/1 blocks valid' ],
		},
		{
			name: 'a new template part',
			change: () => fixture.save( 10, 'wp_template_part', 'header', PARAGRAPH ),
			reported: [ 'Block validation: Bakery wp_template_part 10 "": 1/1 blocks valid' ],
		},
		{
			name: 'content WordPress does not render as a page',
			change: () => {
				fixture.save( 11, 'attachment', 'photo', PARAGRAPH );
				fixture.save( 12, 'page', 'draft', PARAGRAPH, 1, 'auto-draft' );
				fixture.save( 13, 'revision', 'home-revision', PARAGRAPH, 1, 'inherit' );
			},
			reported: [],
		},
		{
			// As `wp post create --post_title=Home` makes one, filled in later.
			name: 'a new page with no content',
			change: () => fixture.save( 14, 'page', 'home-2', ' \n' ),
			reported: [],
		},
	] )( 'reports what a call changed: $name', async ( { change, reported } ) => {
		const check = checkPosts();
		await check.snapshot();
		change();
		expect( ( await check.settle() ).summaries ).toEqual( reported );
		// The block editor is loaded only for content to validate.
		expect( vi.mocked( validateBlocks ).mock.calls.length ).toBe( reported.length );
		// Reported once: the check moves its snapshot on.
		expect( ( await check.settle() ).summaries ).toEqual( [] );
	} );

	it( 'reports nothing for a site it has not seen before', async () => {
		const check = checkPosts();
		fixture.edit( 9, HTML_ONLY );
		expect( await check.settle() ).toEqual( { summaries: [], problems: [], written: [] } );
	} );

	it( 'asks for editable blocks in place of core/html', async () => {
		const check = checkPosts();
		await check.snapshot();
		fixture.edit( 9, HTML_ONLY );
		const { problems } = await check.settle();
		expect( problems.join( '\n' ) ).toContain(
			'1 core/html block(s) hold markup the editor shows as raw HTML'
		);
		// The editor still validates the rest.
		expect( validateBlocks ).toHaveBeenCalled();
	} );

	it( 'saves a lossless editor fix to the post, and compares the post from it', async () => {
		// With an attribute the fix drops, which the summary leads with.
		const ignored = '"id" is not an attribute of core/group, so WordPress ignores it.';
		vi.mocked( validateBlocks ).mockResolvedValue( {
			...losslessFix,
			results: [ { ...losslessFix.results[ 0 ], attributeIssues: [ ignored ] } ],
		} );
		const check = checkPosts();
		await check.snapshot();
		fixture.edit( 9, UNWRAPPED_GROUP );
		expect( await check.settle() ).toEqual( {
			summaries: [
				expect.stringMatching(
					new RegExp(
						`^Block validation: Bakery page 9 "": the page shows nothing of these comment attributes.*\n {2}- ${ ignored.replace(
							/[.*+?^${}()|[\]\\]/g,
							'\\$&'
						) }\nBakery page 9 "": Studio saved the block editor's save of it, which fixes 1 block\\(s\\) that do not match what the block saves, losing nothing, so it now holds what the editor saves$`,
						's'
					)
				),
			],
			problems: [],
			written: [],
		} );
		expect( fixture.content( 9 ) ).toBe( WRAPPED_GROUP );
		expect( existsSync( path.join( fixture.root, 'tmp/page-9.html' ) ) ).toBe( false );
		// What Studio saved is not checked again.
		expect( ( await check.settle() ).summaries ).toEqual( [] );
	} );

	// As activating WooCommerce writes its Cart page, in the same call as the agent writes its own.
	it( 'states the fix of a post written in a call that activated code, and leaves the post as it is', async () => {
		vi.mocked( validateBlocks ).mockResolvedValue( losslessFix );
		const check = checkPosts();
		await check.snapshot();
		fixture.setOptions( { active_plugins: 'a:1:{i:0;s:27:"woocommerce/woocommerce.php";}' } );
		fixture.edit( 9, UNWRAPPED_GROUP );
		const { summaries, problems } = await check.settle();
		expect( summaries ).toEqual( [ 'Block validation: Bakery page 9 "": 1 invalid block(s)' ] );
		expect( problems[ 0 ] ).toContain( "Apply it in the site's folder with `wp post update 9 " );
		expect( fixture.content( 9 ) ).toBe( UNWRAPPED_GROUP );
	} );

	it( 'saves a lossless editor fix next to the site, with the command that applies it, when it cannot save it', async () => {
		saves( false );
		vi.mocked( validateBlocks ).mockResolvedValue( losslessFix );
		const check = checkPosts();
		await check.snapshot();
		fixture.edit( 9, UNWRAPPED_GROUP );
		const { summaries, problems } = await check.settle();
		expect( summaries ).toEqual( [ 'Block validation: Bakery page 9 "": 1 invalid block(s)' ] );
		expect( problems[ 0 ] ).toContain(
			`Apply it in the site's folder with \`wp post update 9 ${ fixture.root
				.split( path.sep )
				.join( '/' ) }/tmp/page-9.html\``
		);
		expect( readFileSync( path.join( fixture.root, 'tmp/page-9.html' ), 'utf8' ) ).toBe(
			WRAPPED_GROUP
		);
	} );

	it( 'names the blocks the saved fix keeps as written', async () => {
		vi.mocked( validateBlocks ).mockResolvedValue( {
			...losslessFix,
			invalidBlocks: 2,
			results: [
				{ ...losslessFix.results[ 0 ], place: '/0' },
				{ ...losslessFix.results[ 0 ], place: '/1', issues: [ 'sticky' ] },
			],
			proposedFix: {
				...losslessFix.proposedFix!,
				losses: [
					{
						place: '/1',
						blockName: 'core/group',
						lost: 'drop the styles position:sticky',
						note: 'drop position:sticky from div.wp-block-group',
					},
				],
			},
		} );
		const check = checkPosts();
		await check.snapshot();
		fixture.edit( 9, UNWRAPPED_GROUP );
		const { summaries, problems } = await check.settle();
		expect( summaries[ 0 ] ).toContain( "Studio saved the block editor's save of it" );
		expect( fixture.content( 9 ) ).toBe( WRAPPED_GROUP );
		expect( problems[ 0 ] ).toContain(
			'core/group: saving it as the block saves it would drop position:sticky from div.wp-block-group, as nothing in its comment attributes saves that.'
		);
	} );

	it( "saves the content with the palette's colors stored as presets", async () => {
		const PRESET = '<!-- wp:group {"backgroundColor":"accent-3"} -->';
		vi.mocked( storePresetValues ).mockResolvedValueOnce( {
			content: PRESET,
			colors: [ { color: '#503AA8', slug: 'accent-3' } ],
			fontSizes: [],
			spacingSizes: [],
		} );
		const check = checkPosts();
		await check.snapshot();
		fixture.edit( 9, UNWRAPPED_GROUP );
		const { summaries, problems } = await check.settle();
		expect( storePresetValues ).toHaveBeenLastCalledWith(
			UNWRAPPED_GROUP,
			'http://localhost:8881',
			{ colors: [ [ 'accent-3', '#503AA8' ] ], fontSizes: [], spacingSizes: [] },
			'post'
		);
		expect( problems ).toEqual( [] );
		expect( summaries ).toEqual( [
			`Block validation: Bakery page 9 "": Studio saved the block editor's save of it, which stores #503AA8 as the palette's accent-3, as the editor stores a palette color (encodeColorValueWithPalette in @wordpress/block-editor), so it follows the palette, losing nothing, so it now holds what the editor saves`,
		] );
		expect( fixture.content( 9 ) ).toBe( PRESET );
	} );

	it( 'reports a validation that cannot run', async () => {
		vi.mocked( validateBlocks ).mockRejectedValue( new Error( 'site is not running' ) );
		const check = checkPosts();
		await check.snapshot();
		fixture.edit( 9, UNWRAPPED_GROUP );
		expect( ( await check.settle() ).summaries ).toEqual( [
			'Block validation: Bakery page 9: not validated (site is not running)',
		] );
		expect( existsSync( path.join( fixture.root, 'tmp' ) ) ).toBe( false );
	} );
} );

describe.runIf( WORDPRESS )( 'a saved template that names no theme', () => {
	let wordpress: HostSite;
	beforeEach( () => {
		const root = mkdtempSync( path.join( os.tmpdir(), 'template-theme-' ) );
		cpSync( WORDPRESS!, root, { recursive: true } );
		wordpress = liveSite( root, 'Workshop' );
	} );
	afterEach( () => rmSync( wordpress.path, { recursive: true, force: true } ) );

	const wp = async ( ...args: string[] ) => {
		const { stdout } = await liveHost( wordpress ).sites.wpCli( wordpress, args );
		return stdout.trim();
	};
	const served = () =>
		wp(
			'eval',
			"echo get_block_template( get_stylesheet() . '//footer', 'wp_template_part' )->source;"
		);

	it.each< {
		name: string;
		theme?: string;
		reported: string[];
		source: string;
		area: string;
	} >( [
		{
			name: "is given the active theme, which then serves it, and the area of the theme's part",
			reported: [
				'Workshop wp_template_part ',
				' "Footer" named no theme, and WordPress serves a saved template or template part only for the theme its wp_theme term names (get_block_templates() in wp-includes/block-template-utils.php). Studio gave it the active theme, ',
			],
			source: 'custom',
			area: 'footer',
		},
		{
			name: 'is left as saved when it names one',
			theme: 'other-theme',
			reported: [],
			source: 'theme',
			area: '',
		},
	] )(
		'$name',
		async ( { theme, reported, source, area } ) => {
			const check = new SiteChanges( liveHost( wordpress ), undefined, async () => [ wordpress ], [
				postContentChanges,
			] );
			await check.snapshot();
			const id = await wp(
				'post',
				'create',
				'--porcelain',
				'--post_type=wp_template_part',
				'--post_name=footer',
				'--post_title=Footer',
				'--post_status=publish',
				`--post_content=${ PARAGRAPH }`
			);
			if ( theme ) {
				await wp( 'post', 'term', 'set', id, 'wp_theme', theme );
			}
			const settled = ( await check.settle() ).summaries;
			const summaries = settled.filter( ( summary ) => summary.includes( 'named no theme' ) );
			expect(
				settled.filter( ( summary ) =>
					summary.includes( `Studio gave it the area of the theme's part it replaces, ${ area },` )
				)
			).toHaveLength( area ? 1 : 0 );
			expect( summaries ).toHaveLength( reported.length ? 1 : 0 );
			for ( const part of reported ) {
				expect( summaries[ 0 ] ).toContain( part );
			}
			if ( reported.length ) {
				expect( summaries[ 0 ] ).toContain( `theme, ${ await activeTheme( wordpress.path ) },` );
			}
			expect( await served() ).toBe( source );
			expect(
				await wp( 'post', 'term', 'list', id, 'wp_template_part_area', '--field=slug' )
			).toBe( area );
		},
		120000
	);

	it( 'runs no WordPress for a part that keeps its area', async () => {
		const host = liveHost( wordpress );
		const ran: string[] = [];
		const counted = {
			...host,
			sites: {
				...host.sites,
				wpCli: async ( site: HostSite, args: string[] ) => {
					ran.push( args.join( ' ' ) );
					return host.sites.wpCli( site, args );
				},
			},
		};
		const check = new SiteChanges( counted, undefined, async () => [ wordpress ], [
			postContentChanges,
		] );
		await check.snapshot();
		const id = await wp(
			'post',
			'create',
			'--porcelain',
			'--post_type=wp_template_part',
			'--post_name=footer',
			'--post_status=publish',
			`--post_content=${ PARAGRAPH }`
		);
		await check.settle();
		expect( await wp( 'post', 'term', 'list', id, 'wp_template_part_area', '--field=slug' ) ).toBe(
			'footer'
		);
		ran.length = 0;
		await wp( 'post', 'update', id, `--post_content=${ PARAGRAPH }${ PARAGRAPH }` );
		await check.settle();
		expect( ran ).toEqual( [] );
	}, 120000 );
} );
