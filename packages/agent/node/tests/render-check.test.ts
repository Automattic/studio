import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeSharedBrowser } from '@studio/agent/node/browser-utils';
import { getRenderCheck, RenderCheck } from '@studio/agent/node/render-check';
import { createFakeHost } from '@studio/agent/node/tests/fake-host';
import type { HostSite } from '@studio/agent/node/host';
import type { AddressInfo } from 'net';

// A browser to render with: Playwright's, or an installed Chrome.
const launchesChromium = () =>
	chromium
		.launch()
		.catch( () => chromium.launch( { channel: 'chrome' } ) )
		.then( async ( browser ) => {
			await browser.close();
			return true;
		} )
		.catch( () => false );

const HEALTHY = 'body { margin: 0; } .row { max-width: 100%; }';
const OVERFLOWING = 'body { margin: 0; } .row { width: 900px; }';

// A Studio site's files: wp-config.php, its SQLite database with a published
// About page, and its active theme's stylesheet, which its pages are served with.
function createSite() {
	const root = mkdtempSync( path.join( os.tmpdir(), 'render-check-' ) );
	writeFileSync( path.join( root, 'wp-config.php' ), "<?php\n$table_prefix = 'wp_';\n" );
	mkdirSync( path.join( root, 'wp-content', 'database' ), { recursive: true } );
	const db = new DatabaseSync( path.join( root, 'wp-content', 'database', '.ht.sqlite' ) );
	db.exec( `
		CREATE TABLE wp_options ( option_name TEXT, option_value TEXT );
		INSERT INTO wp_options VALUES ( 'template', 'bakery' ), ( 'stylesheet', 'bakery' ), ( 'show_on_front', 'posts' );
		CREATE TABLE wp_posts ( ID INTEGER, post_type TEXT, post_status TEXT, post_modified_gmt TEXT, post_content TEXT );
		INSERT INTO wp_posts VALUES ( 5, 'page', 'publish', '2026-01-01 00:00:00', '<p>About us</p>' );
	` );
	db.close();
	const theme = path.join( root, 'wp-content', 'themes', 'bakery' );
	mkdirSync( theme, { recursive: true } );
	const stylesheet = path.join( theme, 'style.css' );
	writeFileSync( stylesheet, HEALTHY );
	return { root, stylesheet };
}

describe( 'RenderCheck in a real browser', () => {
	const site = createSite();
	let server: http.Server;
	let hostSite: HostSite;
	// Holds each response, as a slow site does, once the stylesheet it renders with is read.
	let held: Promise< void > | undefined;
	const requests: string[] = [];

	let chromiumAvailable = false;

	beforeAll( async () => {
		chromiumAvailable = await launchesChromium();
		server = http.createServer( async ( request, response ) => {
			requests.push( request.url ?? '' );
			const css = readFileSync( site.stylesheet, 'utf8' );
			await held;
			const about = request.url === '/?page_id=5';
			response.writeHead( 200, { 'content-type': 'text/html' } );
			response.end(
				`<!doctype html><meta name="viewport" content="width=device-width"><style>${ css }</style>
				<main><h1>${ about ? 'About us' : 'Fresh bread daily' }</h1>
				${
					about
						? // A broken image the site had before the session: the user's, not raised.
						  '<img src="/missing.jpg" alt="Our ovens">'
						: '<div class="row">Sourdough, rye and seeded loaves</div>'
				}</main>`
			);
		} );
		await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
		hostSite = {
			path: site.root,
			url: `http://127.0.0.1:${ ( server.address() as AddressInfo ).port }`,
			name: 'Bakery',
		} as HostSite;
	} );

	beforeEach( ( context ) => {
		if ( ! chromiumAvailable ) {
			context.skip( 'No Chromium to render pages with' );
		}
	} );

	afterAll( async () => {
		await closeSharedBrowser();
		server.close();
		rmSync( site.root, { recursive: true, force: true } );
	} );

	// The verdict of the renders under way, once they finish.
	async function settledReport( check: RenderCheck ) {
		await vi.waitFor( () => expect( check.mayReport() ).toBe( false ), { timeout: 60000 } );
		return check.takeReports();
	}

	function setup() {
		const host = createFakeHost();
		vi.mocked( host.sites.findByFolder ).mockResolvedValue( hostSite );
		vi.mocked( host.sites.isRunning ).mockResolvedValue( true );
		return new RenderCheck( host );
	}

	it( 'reports a page that overflows on mobile, then nothing once it is fixed', async () => {
		writeFileSync( site.stylesheet, HEALTHY );
		const check = setup();
		await check.seen( site.root );

		writeFileSync( site.stylesheet, OVERFLOWING );
		await check.changed( site.root );
		const broken = await check.settleProblems();
		expect( broken ).toContain( 'Studio rendered /, /?page_id=5 at desktop and mobile' );
		expect( broken ).toMatch(
			/- \/ \(mobile\): The page is 9\d\dpx wide in a 390px viewport, so it scrolls sideways\.\n {2}div\.row "Sourdough, rye and seeded loaves" reaches past it/
		);
		expect( broken ).not.toContain( '(desktop)' );
		expect( broken ).not.toContain( 'missing.jpg' );

		writeFileSync( site.stylesheet, `${ HEALTHY }\n` );
		await check.changed( site.root );
		expect( await settledReport( check ) ).toMatch(
			/after the last change: each page loads, .* past what the site had before\.$/
		);
	}, 120000 );

	it( 'drops a render a later change made stale, and renders again', async () => {
		writeFileSync( site.stylesheet, HEALTHY );
		// A third page, so a render has more page loads than it runs at once.
		const db = new DatabaseSync( path.join( site.root, 'wp-content', 'database', '.ht.sqlite' ) );
		db.exec(
			"INSERT INTO wp_posts VALUES ( 6, 'page', 'publish', '2026-01-01 00:00:00', '<p>Menu</p>' )"
		);
		db.close();
		const check = setup();
		await check.seen( site.root );
		const pageLoads = () =>
			requests.filter( ( url ) => url === '/' || url.startsWith( '/?page_id=' ) ).length;

		const gate = () => {
			let open = () => {};
			held = new Promise< void >( ( resolve ) => ( open = resolve ) );
			return open;
		};
		requests.length = 0;
		const releaseStale = gate();
		writeFileSync( site.stylesheet, OVERFLOWING );
		await check.changed( site.root );
		// The render's first page loads read the overflowing stylesheet, then the fix comes.
		await vi.waitFor( () => expect( pageLoads() ).toBe( 4 ), { timeout: 30000 } );
		const releaseCurrent = gate();
		writeFileSync( site.stylesheet, `${ HEALTHY }\n` );
		await check.changed( site.root );
		releaseStale();

		// The stale render loads none of its other 2 pages, and says nothing of what it found.
		await vi.waitFor( () => expect( pageLoads() ).toBe( 4 + 4 ), { timeout: 30000 } );
		expect( await check.takeReports() ).toBe( '' );
		held = undefined;
		releaseCurrent();

		const report = await settledReport( check );
		expect( pageLoads() ).toBe( 4 + 6 );
		expect( report ).toMatch(
			/^Studio rendered \/, \/\?page_id=5, \/\?page_id=6 .*: each page loads/
		);
		expect( report ).not.toContain( 'px wide' );
	}, 120000 );
} );

describe( 'getRenderCheck', () => {
	it( 'starts nothing unless STUDIO_AGENT_RENDER_CHECK=1', () => {
		const host = createFakeHost();
		const session = {};
		vi.stubEnv( 'STUDIO_AGENT_RENDER_CHECK', '' );
		expect( getRenderCheck( session, host ) ).toBeUndefined();
		vi.stubEnv( 'STUDIO_AGENT_RENDER_CHECK', '1' );
		const check = getRenderCheck( session, host );
		expect( check ).toBeInstanceOf( RenderCheck );
		expect( getRenderCheck( session, host ) ).toBe( check );
		vi.unstubAllEnvs();
	} );
} );
