// Full-page screenshots of every page of every site a run kept, on a desktop
// and a phone, for the HTML viewer (lib/view.mjs). Each site starts on its own
// as for measure, and stops after.
//
// <run>/screenshots/<site>/<page>-desktop.jpg and <page>-mobile.jpg
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromePath, keptSites, pageUrls, startSite } from './measure.mjs';

const VIEWPORTS = {
	desktop: { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false },
	mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const MAX_HEIGHT = 9000;
const QUALITY = 78;

function pageSlug( urlPath ) {
	const slug = urlPath
		.replace( /^\/|\/$/g, '' )
		.replace( /[^a-z0-9]+/gi, '-' )
		.toLowerCase();
	return slug || 'home';
}

// A kept site from Modal ran at its own port there. Agents often wrote that
// absolute origin into content and templates, so on another port those
// images fail: send requests for the old origin to the running site.
async function mapOldOrigin( page, site, origin ) {
	if ( ! site.port ) return;
	const old = `http://localhost:${ site.port }`;
	if ( old === origin ) return;
	await page.route( `${ old }/**`, ( route ) =>
		route.continue( { url: origin + route.request().url().slice( old.length ) } )
	);
}

async function shoot( page, url ) {
	await page.goto( url, { waitUntil: 'networkidle', timeout: 60_000 } ).catch( () => {} );
	// Scroll down and back, so lazy images load and scroll-in sections show.
	await page.evaluate( async () => {
		for ( let y = 0; y < document.body.scrollHeight; y += 600 ) {
			window.scrollTo( 0, y );
			await new Promise( ( resolve ) => setTimeout( resolve, 120 ) );
		}
		window.scrollTo( 0, 0 );
		await new Promise( ( resolve ) => setTimeout( resolve, 800 ) );
	} );
	await page.waitForLoadState( 'networkidle', { timeout: 15_000 } ).catch( () => {} );
	const { width, height } = await page.evaluate( () => ( {
		width: document.documentElement.clientWidth,
		height: document.documentElement.scrollHeight,
	} ) );
	return page.screenshot( {
		fullPage: true,
		type: 'jpeg',
		quality: QUALITY,
		clip: { x: 0, y: 0, width, height: Math.min( height, MAX_HEIGHT ) },
	} );
}

export async function captureRun( runDir, { studioCli, log = () => {} } ) {
	const sites = keptSites( runDir );
	const manifest = { pages: [] };
	if ( ! sites.length ) return { ...manifest, error: 'no kept site' };
	const { chromium } = await import( 'playwright' );
	let executablePath;
	try {
		executablePath = chromePath();
	} catch {
		executablePath = undefined;
	}
	const browser = await chromium.launch( { executablePath, headless: true } );
	const errors = [];
	try {
		const contexts = Object.fromEntries(
			await Promise.all(
				Object.entries( VIEWPORTS ).map( async ( [ name, { width, height, ...rest } ] ) => [
					name,
					// Reduced motion: scroll-in animations otherwise leave sections half faded in.
					await browser.newContext( {
						viewport: { width, height },
						reducedMotion: 'reduce',
						...rest,
					} ),
				] )
			)
		);
		for ( const site of sites ) {
			const siteName = path.basename( site.path );
			let running;
			try {
				running = await startSite( site, studioCli );
				const pages = Object.fromEntries(
					await Promise.all(
						Object.entries( contexts ).map( async ( [ name, context ] ) => {
							const page = await context.newPage();
							await mapOldOrigin( page, site, running.origin );
							return [ name, page ];
						} )
					)
				);
				for ( const url of pageUrls( running.wp, running.origin ) ) {
					const urlPath = new URL( url ).pathname;
					const entry = { site: siteName, path: urlPath, desktop: null, mobile: null };
					for ( const [ name, page ] of Object.entries( pages ) ) {
						const rel = path.join(
							'screenshots',
							siteName,
							`${ pageSlug( urlPath ) }-${ name }.jpg`
						);
						mkdirSync( path.dirname( path.join( runDir, rel ) ), { recursive: true } );
						writeFileSync( path.join( runDir, rel ), await shoot( page, url ) );
						entry[ name ] = rel.split( path.sep ).join( '/' );
					}
					manifest.pages.push( entry );
					log( `  ${ siteName } ${ urlPath }` );
				}
				await Promise.all( Object.values( pages ).map( ( page ) => page.close() ) );
			} catch ( error ) {
				errors.push( `${ siteName }: ${ error instanceof Error ? error.message : error }` );
			} finally {
				running?.stop();
			}
		}
	} finally {
		await browser.close();
	}
	if ( errors.length ) manifest.error = errors.join( '; ' );
	writeFileSync( path.join( runDir, 'screenshots.json' ), JSON.stringify( manifest, null, 2 ) );
	return manifest;
}
