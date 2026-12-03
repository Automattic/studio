import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getSharedBrowser, openSharedPage } from '@studio/agent/node/browser-utils';
import { parseWebUrl } from '@studio/agent/node/page-urls';
import type { Page, Response } from 'playwright';

export interface PageOptions {
	viewport?: { width: number; height: number };
	deviceScaleFactor?: number;
	colorScheme?: 'light' | 'dark';
	// Emulates prefers-reduced-motion, so captures don't catch animations midway.
	reducedMotion?: boolean;
	// Runs in the page before its own scripts.
	initScript?: () => void;
	// 'networkidle' waits up to 30 seconds for the network to go quiet; by default
	// the page is ready once its DOM is, plus up to 2.5 seconds of quiet.
	waitUntil?: 'networkidle';
	// Which URLs the page may load, redirects and frames included; see `checkPageUrl`.
	allowUrl?: ( url: string ) => boolean;
	// The page is a Studio site's, served with a certificate from Studio's own CA,
	// which this browser may not trust. Other pages keep certificate checks.
	siteCertificate?: boolean;
}

const PAGE_LOAD_TIMEOUT_MS = 30_000;
const PAGE_SETTLE_TIMEOUT_MS = 2500;

const statuses = new WeakMap< Page, number >();
const responses = new WeakMap< Page, Response >();

// The requests a page has open, from before it navigates: what it loads
// without them is all it loads, where waiting for 500ms of no network
// activity ('networkidle') adds that half second to every page.
function trackRequests( page: Page ): () => number {
	const open = new Set< unknown >();
	const done = ( request: unknown ) => open.delete( request );
	page.on( 'request', ( request ) => open.add( request ) );
	page.on( 'requestfinished', done );
	page.on( 'requestfailed', done );
	return () => open.size;
}

// Settled once no request the page made is open across a paint: what it
// loads, and what its scripts fetch as it loads.
async function waitForPageToSettle( page: Page, openRequests: () => number ): Promise< void > {
	const end = Date.now() + PAGE_SETTLE_TIMEOUT_MS;
	const paint = () =>
		page
			.evaluate(
				() =>
					new Promise< void >( ( resolve ) =>
						requestAnimationFrame( () => requestAnimationFrame( () => resolve() ) )
					)
			)
			.catch( () => {} );
	await paint();
	while ( openRequests() > 0 && Date.now() < end ) {
		await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
		if ( openRequests() === 0 ) {
			await paint();
		}
	}
}

/**
 * Opens a page in the shared browser and resolves once it has loaded. `signIn`
 * opens a site page as the site's administrator; `html` renders a document of
 * its own, served at `at` when given, so the site's stylesheets it links are
 * of its own origin and their rules readable (CSSStyleSheet.cssRules).
 */
export async function openPage(
	target: { url: string; signIn?: boolean } | { html: string; at?: string },
	options: PageOptions = {}
): Promise< Page > {
	if ( 'url' in target ) {
		parseWebUrl( target.url );
	}
	const page = await openSharedPage( {
		viewport: options.viewport,
		deviceScaleFactor: options.deviceScaleFactor,
		ignoreHTTPSErrors: !! options.siteCertificate,
	} );
	try {
		if ( options.reducedMotion || options.colorScheme ) {
			await page.emulateMedia( {
				...( options.reducedMotion ? { reducedMotion: 'reduce' as const } : {} ),
				...( options.colorScheme ? { colorScheme: options.colorScheme } : {} ),
			} );
		}
		const { allowUrl } = options;
		if ( allowUrl ) {
			await page.route( '**/*', ( route ) =>
				allowUrl( route.request().url() ) ? route.continue() : route.abort( 'blockedbyclient' )
			);
		}
		const openRequests = trackRequests( page );
		if ( options.initScript ) {
			await page.addInitScript( options.initScript );
		}
		let url: string;
		if ( 'html' in target && target.at ) {
			const { html } = target;
			url = target.at;
			await page.route( url, ( route ) =>
				route.fulfill( { status: 200, contentType: 'text/html; charset=utf-8', body: html } )
			);
		} else if ( 'html' in target ) {
			// A file rather than page.setContent, so the document's file: references load.
			const directory = await mkdtemp( path.join( os.tmpdir(), 'studio-page-' ) );
			page.once( 'close', () => void rm( directory, { recursive: true, force: true } ) );
			const documentFile = path.join( directory, 'index.html' );
			// The BOM makes the browser read the file as UTF-8 even when the
			// document does not declare a charset.
			await writeFile( documentFile, `\ufeff${ target.html }` );
			url = pathToFileURL( documentFile ).href;
		} else if ( target.signIn ) {
			const { origin, pathname, search } = new URL( target.url );
			url = `${ origin }/studio-auto-login?redirect_to=${ encodeURIComponent(
				pathname + search
			) }`;
		} else {
			url = target.url;
		}
		const response = await page.goto( url, {
			waitUntil: options.waitUntil ?? 'domcontentloaded',
			timeout: PAGE_LOAD_TIMEOUT_MS,
		} );
		if ( options.waitUntil !== 'networkidle' ) {
			await waitForPageToSettle( page, openRequests );
		}
		// Routes miss the requests a redirect makes, so check where the page and its frames ended up.
		const blocked = allowUrl && page.frames().find( ( frame ) => ! allowUrl( frame.url() ) );
		if ( blocked ) {
			throw new Error(
				`The page went to ${ new URL( blocked.url() ).origin }, which cannot be opened.`
			);
		}
		statuses.set( page, response?.status() ?? 0 );
		if ( response && ! ( 'html' in target ) ) {
			responses.set( page, response );
		}
		return page;
	} catch ( error ) {
		await page.close().catch( () => {} );
		throw error;
	}
}

// The HTTP status of the page's own response; 0 for a rendered document.
export function pageStatus( page: Page ): number {
	return statuses.get( page ) ?? 0;
}

// The HTML the server sent for a site page, before its scripts ran; undefined for a rendered document.
export async function pageHtml( page: Page ): Promise< string | undefined > {
	return responses
		.get( page )
		?.text()
		.catch( () => undefined );
}

// Fetches a text resource, such as a site's robots.txt, without a page.
export async function fetchText(
	url: string,
	options: Pick< PageOptions, 'siteCertificate' > = {}
): Promise< { status: number; body: string } > {
	parseWebUrl( url );
	const browser = await getSharedBrowser();
	const context = await browser.newContext( { ignoreHTTPSErrors: !! options.siteCertificate } );
	try {
		const response = await context.request.get( url, {
			failOnStatusCode: false,
			timeout: 10_000,
		} );
		return { status: response.status(), body: await response.text() };
	} finally {
		await context.close();
	}
}
