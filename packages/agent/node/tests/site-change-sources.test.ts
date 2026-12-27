import http from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SiteChanges } from '@studio/agent/node/site-changes';
import { createFakeHost, fakeSite } from './fake-host';
import { createWordPressSite, type WordPressSiteFixture } from './wordpress-site';

// The running site's answers, by path and query; any other page renders.
const answers = new Map< string, { status: number; body: string } >();
const server = http.createServer( ( request, response ) => {
	const answer = answers.get( request.url ?? '' ) ?? { status: 200, body: '<html>ok</html>' };
	response.writeHead( answer.status, { 'Content-Type': 'text/html' } );
	response.end( answer.body );
} );
let siteUrl = '';

beforeAll( async () => {
	await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
	const address = server.address();
	siteUrl = `http://127.0.0.1:${ typeof address === 'object' && address ? address.port : 0 }`;
} );
afterAll( () => new Promise< void >( ( resolve ) => server.close( () => resolve() ) ) );

const FATAL =
	'<br />\n<b>Fatal error</b>:  Uncaught Error: Call to undefined function studio_missing() in /wp-content/themes/studio-theme/functions.php:3';
const FRONT_PAGE_WITHOUT_CONTENT =
	'<!-- wp:template-part {"slug":"header"} /--><!-- wp:heading --><h2>Welcome</h2><!-- /wp:heading -->';
const HEADER_WITH_ANCHOR =
	'<!-- wp:site-title /--><!-- wp:navigation --><!-- wp:navigation-link {"label":"Services","url":"#services","kind":"custom"} /--><!-- /wp:navigation -->';

interface Case {
	name: string;
	// The site as Studio first sees it in the session.
	before?: ( site: WordPressSiteFixture ) => void;
	// What the turn does to it.
	turn: ( site: WordPressSiteFixture ) => void;
	raised?: RegExp;
	stopped?: boolean;
	followUp?: ( site: WordPressSiteFixture ) => void;
}

const cases: Case[] = [
	{
		name: 'a front-page template without post-content',
		turn: ( site ) => site.themeFile( 'templates/front-page.html', FRONT_PAGE_WITHOUT_CONTENT ),
		raised:
			/^WordPress renders wp-content\/themes\/studio-theme\/templates\/front-page\.html at the front page .* no core\/post-content block, .* page 2 "Home"/,
	},
	{
		name: 'a front-page template saved in the Site Editor without post-content',
		turn: ( site ) => site.saveTemplate( 20, 'front-page', FRONT_PAGE_WITHOUT_CONTENT ),
		raised:
			/^WordPress renders the front-page template saved in the Site Editor \(post 20\) at the front page /,
	},
	{
		name: 'a problem fixed by a later call in the same turn',
		turn: ( site ) => site.themeFile( 'templates/front-page.html', FRONT_PAGE_WITHOUT_CONTENT ),
		followUp: ( site ) =>
			site.themeFile( 'templates/front-page.html', '<!-- wp:post-content /-->' ),
	},
	{
		name: 'a front-page template with post-content',
		turn: ( site ) =>
			site.themeFile(
				'templates/front-page.html',
				`${ FRONT_PAGE_WITHOUT_CONTENT }<!-- wp:post-content /-->`
			),
	},
	{
		name: 'a front-page template without post-content the site already had',
		before: ( site ) => site.themeFile( 'templates/front-page.html', FRONT_PAGE_WITHOUT_CONTENT ),
		turn: ( site ) =>
			site.editPost( 3, '<!-- wp:paragraph --><p>About us, again</p><!-- /wp:paragraph -->' ),
	},
	{
		name: 'a header link to a section only the home page has',
		turn: ( site ) => site.themeFile( 'parts/header.html', HEADER_WITH_ANCHOR ),
		raised:
			/^wp-content\/themes\/studio-theme\/parts\/header\.html links to "#services", which only the home page \(page 2 "Home"\) has\..* "\/#services"/,
	},
	{
		name: 'a header link to the home page section',
		turn: ( site ) =>
			site.themeFile(
				'parts/header.html',
				HEADER_WITH_ANCHOR.replace( '"#services"', '"/#services"' )
			),
	},
	{
		name: 'a header link to a home page section the site already had',
		before: ( site ) => site.themeFile( 'parts/header.html', HEADER_WITH_ANCHOR ),
		turn: ( site ) =>
			site.themeFile(
				'parts/footer.html',
				'<!-- wp:paragraph --><p>© 2026</p><!-- /wp:paragraph -->'
			),
	},
	{
		name: 'a menu link to a page the turn made a draft',
		turn: ( site ) => site.setPostStatus( 5, 'draft' ),
		raised:
			/^the navigation menu "Header navigation" \(post 10\) links "Contact" to page 5 "Contact", which is a draft, so visitors cannot open it/,
	},
	{
		name: 'a menu link to a page the turn trashed',
		turn: ( site ) => site.setPostStatus( 3, 'trash' ),
		raised: /links "About" to page 3 "About", which is in the trash/,
	},
	{
		name: 'a menu link to a page the turn deleted',
		turn: ( site ) => site.deletePost( 3 ),
		raised: /links "About" to post 3, which does not exist/,
	},
	{
		// How WordPress stores a draft: it has no slug until it is published.
		name: 'a menu link by address to a draft the turn added',
		turn: ( site ) => {
			site.savePost( 30, 'page', 'Our Prices', '', 'draft', '' );
			site.editPost(
				10,
				'<!-- wp:navigation-link {"label":"Prices","url":"/our-prices/"} /--><!-- wp:navigation-link {"label":"About","url":"/about/"} /--><!-- wp:navigation-link {"label":"Elsewhere","url":"https://example.com/our-prices/"} /-->'
			);
		},
		raised:
			/links "Prices" to page 30 "Our Prices", which is a draft, .* the menu shows the link, and it leads to a 404/,
	},
	{
		name: 'a menu link to a published page',
		turn: ( site ) =>
			site.editPost( 5, '<!-- wp:paragraph --><p>Write to us today</p><!-- /wp:paragraph -->' ),
	},
	{
		name: 'a menu link to a draft the site already had',
		before: ( site ) => site.setPostStatus( 5, 'draft' ),
		turn: ( site ) =>
			site.editPost( 3, '<!-- wp:paragraph --><p>About us, again</p><!-- /wp:paragraph -->' ),
	},
	{
		name: 'a changed page the site answers with a server error',
		turn: ( site ) => {
			answers.set( '/?page_id=3', { status: 500, body: '' } );
			site.editPost( 3, '<!-- wp:shortcode -->[broken]<!-- /wp:shortcode -->' );
		},
		raised:
			/^page 3 "About" fails to render: at http:\/\/127\.0\.0\.1:\d+\/\?page_id=3 the site answers HTTP 500\./,
	},
	{
		name: 'a changed template part whose page shows a PHP fatal error',
		turn: ( site ) => {
			answers.set( '/', { status: 200, body: FATAL } );
			site.themeFile( 'parts/footer.html', '<!-- wp:pattern {"slug":"studio-theme/missing"} /-->' );
		},
		raised:
			/^the footer template part fails to render: .* PHP fatal error \(HTTP 200\): Uncaught Error: Call to undefined function studio_missing\(\)/,
	},
	{
		name: 'a changed page on a stopped site',
		stopped: true,
		turn: ( site ) => {
			answers.set( '/?page_id=3', { status: 500, body: '' } );
			site.editPost( 3, 'Changed' );
		},
	},
	{
		name: 'a changed page that renders',
		turn: ( site ) =>
			site.editPost( 3, '<!-- wp:paragraph --><p>About us, again</p><!-- /wp:paragraph -->' ),
	},
	{
		name: 'a page the site already failed to render, which the turn left alone',
		before: () => answers.set( '/?page_id=5', { status: 500, body: '' } ),
		turn: ( site ) =>
			site.editPost( 3, '<!-- wp:paragraph --><p>About us, again</p><!-- /wp:paragraph -->' ),
	},
];

describe( 'SiteChanges', () => {
	let site: WordPressSiteFixture | undefined;

	afterEach( () => {
		answers.clear();
		site?.remove();
		site = undefined;
	} );

	it.each( cases )( '$name', async ( { before, turn, raised, stopped, followUp } ) => {
		site = createWordPressSite();
		const host = createFakeHost();
		vi.mocked( host.sites.findByFolder ).mockResolvedValue( {
			...fakeSite,
			path: site.root,
			url: siteUrl,
		} );
		vi.mocked( host.sites.isRunning ).mockResolvedValue( ! stopped );
		const checks = new SiteChanges( host );
		before?.( site );
		const beforeCall = await checks.snapshot( [ { ...fakeSite, path: site.root } ] );
		turn( site );
		expect( await checks.settle( beforeCall, 'chat' ) ).toEqual( [] );

		if ( followUp ) {
			const nextCall = await checks.snapshot( [ { ...fakeSite, path: site.root } ] );
			followUp( site );
			await checks.settle( nextCall, 'chat' );
		}
		const problems = await checks.raise();

		if ( raised ) {
			expect( problems ).toEqual( [ expect.stringMatching( raised ) ] );
			// Another call changes the site, but leaves this problem open.
			const nextCall = await checks.snapshot( [ { ...fakeSite, path: site.root } ] );
			site.themeFile( 'style.css', '/* Theme Name: Studio Theme */\nbody { color: black; }' );
			await checks.settle( nextCall, 'chat' );
			expect( await checks.raise() ).toEqual( [] );
		} else {
			expect( problems ).toEqual( [] );
		}
	} );
} );
