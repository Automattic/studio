// Measures the sites a run built: block usage, Lighthouse, page weight,
// custom CSS/JS, time to first byte and load time. Each kept site
// (<run>/sites/) starts on its own, under a temp Studio config and process
// manager, so the user's own Studio and sites are never touched.
import { spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockUsage, median, medianOf } from './site-metrics.mjs';

const STUDIO_HOME = path.join( os.homedir(), '.studio' );
const STUDIO_DOWNLOADS = [ 'server-files', 'php-bin', 'import-runtime', 'mu-plugins' ];

const LIGHTHOUSE_RUNS = 3;
const LOAD_RUNS = 3;
const TTFB_HITS = 10;
// Lighthouse's own mobile "Slow 4G" numbers (throttling.mobileSlow4G), used
// for the load-time runs too, so both speak of the same network.
const SLOW_4G = { rttMs: 150, downKbps: 1638.4, upKbps: 750 };

export function chromePath() {
	if ( process.env.CHROME_PATH ) return process.env.CHROME_PATH;
	const base =
		process.env.PLAYWRIGHT_BROWSERS_PATH ||
		( process.platform === 'darwin'
			? path.join( os.homedir(), 'Library/Caches/ms-playwright' )
			: path.join( os.homedir(), '.cache/ms-playwright' ) );
	const dirs = existsSync( base )
		? readdirSync( base )
				.filter( ( d ) => /^chromium-\d+$/.test( d ) )
				.sort( ( a, b ) => Number( b.split( '-' )[ 1 ] ) - Number( a.split( '-' )[ 1 ] ) )
		: [];
	for ( const dir of dirs ) {
		for ( const app of [
			'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
			'chrome-linux64/chrome',
			'chrome-linux/chrome',
		] ) {
			if ( existsSync( path.join( base, dir, app ) ) ) return path.join( base, dir, app );
		}
	}
	throw new Error( 'No Chromium found. Set CHROME_PATH.' );
}

function freePort() {
	return new Promise( ( resolve, reject ) => {
		const server = net.createServer();
		server.once( 'error', reject );
		server.listen( 0, '127.0.0.1', () => {
			const { port } = server.address();
			server.close( () => resolve( port ) );
		} );
	} );
}

// Starts one kept site under a temp Studio config. Returns its origin, a
// `wp` runner and `stop`.
// `studioCli` is the built CLI (apps/cli/dist/cli/main.mjs) of the Studio
// version that made the site.
export async function startSite( site, studioCli ) {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-measure-' ) );
	const cfg = path.join( dir, 'config' );
	const pm = path.join( dir, 'pm' );
	mkdirSync( cfg );
	mkdirSync( pm );
	for ( const name of STUDIO_DOWNLOADS ) {
		if ( existsSync( path.join( STUDIO_HOME, name ) ) ) {
			symlinkSync( path.join( STUDIO_HOME, name ), path.join( cfg, name ) );
		}
	}
	const port = await freePort();
	writeFileSync(
		path.join( cfg, 'config.json' ),
		JSON.stringify( { version: 2, sites: [ { ...site, port, originalPath: undefined } ] } )
	);
	const env = {
		...process.env,
		E2E: '1',
		DEV_CONFIG_DIR: cfg,
		STUDIO_PROCESS_MANAGER_HOME: pm,
		E2E_SITES_ROOT: path.dirname( site.path ),
	};
	const studio = ( args, cwd ) =>
		spawnSync( process.execPath, [ studioCli, ...args ], {
			env,
			cwd,
			encoding: 'utf8',
			timeout: 300_000,
		} );
	const started = studio( [ 'start', '--path', site.path, '--skip-browser' ] );
	const origin = `http://localhost:${ port }`;
	const stop = () => {
		studio( [ 'stop', '--path', site.path ] );
		// The temp process manager daemon: found by its own home in its env.
		const ps =
			spawnSync( 'ps', [ '-Ao', 'pid,command', 'eww' ], { encoding: 'utf8' } ).stdout ?? '';
		for ( const line of ps.split( '\n' ) ) {
			if ( line.includes( `STUDIO_PROCESS_MANAGER_HOME=${ pm }` ) ) {
				const pid = Number( line.trim().split( /\s+/ )[ 0 ] );
				if ( pid && pid !== process.pid ) {
					try {
						process.kill( pid );
					} catch {
						// Best effort: go on without it.
					}
				}
			}
		}
		rmSync( dir, { recursive: true, force: true } );
	};
	if ( started.status !== 0 ) {
		stop();
		throw new Error(
			`studio start failed: ${ ( started.stderr || started.stdout ).slice( -500 ) }`
		);
	}
	const wp = ( args ) => {
		const out = studio( [ 'wp', '--path', site.path, ...args ] );
		if ( process.env.BENCH_DEBUG ) console.error( out.status, out.stderr?.slice( -800 ) );
		return ( out.stdout ?? '' ).trim();
	};
	return { origin, wp, stop };
}

// The front page and every published page, as URLs on `origin`.
export function pageUrls( wp, origin ) {
	const urls = new Set( [ `${ origin }/` ] );
	for ( const line of wp( [
		'post',
		'list',
		'--post_type=page',
		'--post_status=publish',
		'--field=url',
	] ).split( '\n' ) ) {
		const match = line.trim().match( /^https?:\/\/[^/]+(\/.*)?$/ );
		if ( match ) urls.add( `${ origin }${ match[ 1 ] ?? '/' }` );
	}
	return [ ...urls ];
}

async function ttfb( url, hits = TTFB_HITS ) {
	const hit = async () => {
		const start = performance.now();
		const response = await fetch( url, { redirect: 'manual' } );
		const ms = performance.now() - start;
		await response.arrayBuffer();
		return ms;
	};
	await hit();
	const times = [];
	for ( let i = 0; i < hits; i++ ) times.push( await hit() );
	return Math.round( median( times ) * 10 ) / 10;
}

// One Lighthouse run, mobile defaults (simulated Slow 4G, 4x CPU slowdown).
async function lighthouseOnce( url, chrome ) {
	const { default: lighthouse } = await import( 'lighthouse' );
	const result = await lighthouse( url, {
		port: chrome.port,
		output: 'json',
		logLevel: 'error',
		onlyCategories: [ 'performance', 'accessibility', 'best-practices', 'seo' ],
	} );
	const { categories: c, audits: a } = result.lhr;
	const items = a[ 'resource-summary' ]?.details?.items ?? [];
	const of = ( type ) => items.find( ( item ) => item.resourceType === type );
	const score = ( cat ) => ( cat?.score == null ? null : Math.round( cat.score * 100 ) );
	return {
		performance: score( c.performance ),
		accessibility: score( c.accessibility ),
		bestPractices: score( c[ 'best-practices' ] ),
		seo: score( c.seo ),
		lcpMs: a[ 'largest-contentful-paint' ]?.numericValue ?? null,
		cls: a[ 'cumulative-layout-shift' ]?.numericValue ?? null,
		tbtMs: a[ 'total-blocking-time' ]?.numericValue ?? null,
		totalBytes: a[ 'total-byte-weight' ]?.numericValue ?? of( 'total' )?.transferSize ?? null,
		imageBytes: of( 'image' )?.transferSize ?? 0,
		cssBytes: of( 'stylesheet' )?.transferSize ?? 0,
		jsBytes: of( 'script' )?.transferSize ?? 0,
		requests:
			of( 'total' )?.requestCount ?? a[ 'network-requests' ]?.details?.items?.length ?? null,
	};
}

const LH_KEYS = [
	'performance',
	'accessibility',
	'bestPractices',
	'seo',
	'lcpMs',
	'cls',
	'tbtMs',
	'totalBytes',
	'imageBytes',
	'cssBytes',
	'jsBytes',
	'requests',
];

// `load` event time with the network throttled to Slow 4G over CDP, cache off.
async function loadTimes( urls, executablePath ) {
	const { chromium } = await import( 'playwright' );
	const browser = await chromium.launch( { executablePath, headless: true } );
	const out = {};
	try {
		for ( const url of urls ) {
			const times = [];
			for ( let i = 0; i < LOAD_RUNS; i++ ) {
				const context = await browser.newContext( { viewport: { width: 412, height: 823 } } );
				const page = await context.newPage();
				const cdp = await context.newCDPSession( page );
				await cdp.send( 'Network.enable' );
				await cdp.send( 'Network.setCacheDisabled', { cacheDisabled: true } );
				await cdp.send( 'Network.emulateNetworkConditions', {
					offline: false,
					latency: SLOW_4G.rttMs,
					downloadThroughput: ( SLOW_4G.downKbps * 1024 ) / 8,
					uploadThroughput: ( SLOW_4G.upKbps * 1024 ) / 8,
				} );
				await page.goto( url, { waitUntil: 'load', timeout: 180_000 } );
				const ms = await page.evaluate( () => {
					const [ nav ] = performance.getEntriesByType( 'navigation' );
					return nav ? nav.loadEventStart : null;
				} );
				times.push( ms );
				await context.close();
			}
			out[ url ] = Math.round( median( times ) );
		}
	} finally {
		await browser.close();
	}
	return out;
}

const bytes = ( file ) => statSync( file ).size;

function filesUnder( dir, ext ) {
	const out = [];
	if ( ! existsSync( dir ) ) return out;
	for ( const entry of readdirSync( dir, { withFileTypes: true } ) ) {
		if ( entry.name === 'node_modules' || entry.name.startsWith( '.' ) ) continue;
		const p = path.join( dir, entry.name );
		if ( entry.isDirectory() ) out.push( ...filesUnder( p, ext ) );
		else if ( ext.test( entry.name ) ) out.push( p );
	}
	return out;
}

// CSS and JS the run wrote: the active theme's own .css/.js files (only the
// changed ones when it is a WordPress.org theme changed in place), plus the
// Customizer's custom CSS and the global styles' custom CSS.
export function customCode( outcomeSite, sitePath ) {
	const stylesheet = outcomeSite?.theme?.stylesheet;
	const themeDir = stylesheet ? path.join( sitePath, 'wp-content/themes', stylesheet ) : null;
	const changes = outcomeSite?.themeChanges;
	let css = 0;
	let js = 0;
	let minified = 0;
	if ( themeDir ) {
		for ( const file of filesUnder( themeDir, /\.(css|js|mjs)$/i ) ) {
			const rel = path.relative( themeDir, file );
			if ( Array.isArray( changes ) && ! changes.includes( rel ) ) continue;
			if ( /\.min\.(css|js)$/i.test( rel ) ) minified += bytes( file );
			if ( /\.css$/i.test( rel ) ) css += bytes( file );
			else js += bytes( file );
		}
	}
	const customizerCss = ( outcomeSite?.customCss ?? '' ).length;
	const globalCss = ( outcomeSite?.userGlobalStyles?.styles?.css ?? '' ).length;
	return {
		themeCssBytes: css,
		themeJsBytes: js,
		customizerCssBytes: customizerCss,
		globalStylesCssBytes: globalCss,
		customCssBytes: css + customizerCss + globalCss,
		customJsBytes: js,
		minifiedBytes: minified,
	};
}

// The sites a run kept (<run>/sites/eval-config.json), with their paths here.
// A Modal run's paths are on the Volume (/results/…); here the site is the
// folder of the same name beside the config.
export function keptSites( runDir ) {
	const sitesDir = path.join( runDir, 'sites' );
	const file = path.join( sitesDir, 'eval-config.json' );
	if ( ! existsSync( file ) ) return [];
	return JSON.parse( readFileSync( file, 'utf8' ) ).sites.map( ( entry ) => {
		const at = path.resolve( sitesDir, entry.path );
		const beside = path.join( sitesDir, path.basename( entry.path ) );
		return { ...entry, path: existsSync( at ) || ! existsSync( beside ) ? at : beside };
	} );
}

export async function measureRun( dir, { studioCli } ) {
	const runDir = path.resolve( dir );
	const result = JSON.parse( readFileSync( path.join( runDir, 'eval-result.json' ), 'utf8' ) );
	const outcome = result.outcome ?? {};
	const usage = blockUsage( outcome );
	const kept = keptSites( runDir );
	const created = ( outcome.sites ?? [] ).filter( ( s ) => s.created );
	const site = { measuredAt: new Date().toISOString(), blockUsage: usage, sites: [] };
	if ( ! kept.length ) {
		site.error = 'no kept site';
		return site;
	}
	const executablePath = chromePath();
	const { launch } = await import( 'chrome-launcher' );
	for ( const entry of kept ) {
		const outcomeSite =
			created.find( ( s ) => path.basename( s.path ?? '' ) === path.basename( entry.path ) ) ??
			created[ 0 ];
		const one = { name: entry.name, pages: [] };
		site.sites.push( one );
		let running;
		try {
			running = await startSite( entry, studioCli );
			const urls = pageUrls( running.wp, running.origin );
			one.custom = customCode( outcomeSite, entry.path );
			const chrome = await launch( {
				chromePath: executablePath,
				chromeFlags: [
					'--headless=new',
					'--no-first-run',
					'--disable-extensions',
					// Chrome's sandbox needs a user other than root, which a Linux container doesn't have.
					...( process.platform === 'linux' ? [ '--no-sandbox' ] : [] ),
				],
			} );
			try {
				for ( const url of urls ) {
					const runs = [];
					for ( let i = 0; i < LIGHTHOUSE_RUNS; i++ )
						runs.push( await lighthouseOnce( url, chrome ) );
					one.pages.push( {
						path: new URL( url ).pathname,
						ttfbMs: await ttfb( url ),
						lighthouse: medianOf( runs, LH_KEYS ),
					} );
				}
			} finally {
				await chrome.kill();
			}
			const loads = await loadTimes( urls, executablePath );
			for ( const page of one.pages )
				page.loadMs = loads[ `${ running.origin }${ page.path }` ] ?? null;
		} catch ( error ) {
			one.error = error instanceof Error ? error.message : String( error );
		} finally {
			running?.stop();
		}
	}
	// Per run: median over every measured page of every site.
	const pages = site.sites.flatMap( ( s ) => s.pages );
	site.summary = {
		pages: pages.length,
		...medianOf(
			pages.map( ( p ) => ( { ...p.lighthouse, ttfbMs: p.ttfbMs, loadMs: p.loadMs } ) ),
			[ ...LH_KEYS, 'ttfbMs', 'loadMs' ]
		),
		customCssBytes: site.sites.reduce( ( n, s ) => n + ( s.custom?.customCssBytes ?? 0 ), 0 ),
		customJsBytes: site.sites.reduce( ( n, s ) => n + ( s.custom?.customJsBytes ?? 0 ), 0 ),
	};
	const errors = site.sites.filter( ( s ) => s.error ).map( ( s ) => `${ s.name }: ${ s.error }` );
	if ( errors.length ) site.error = errors.join( '; ' );
	site.method = {
		lighthouse: createRequire( import.meta.url )( 'lighthouse/package.json' ).version,
		lighthouseRuns: LIGHTHOUSE_RUNS,
		lighthouseThrottling: 'mobile default: simulated Slow 4G, 4x CPU',
		load: `Playwright + CDP throttling ${ SLOW_4G.downKbps } kbps down / ${ SLOW_4G.upKbps } kbps up / ${ SLOW_4G.rttMs } ms RTT, cache off, ${ LOAD_RUNS } runs, median of navigation loadEventStart`,
		ttfb: `fetch, 1 warm-up then median of ${ TTFB_HITS }`,
		chrome: executablePath,
	};
	writeFileSync( path.join( runDir, 'site-metrics.json' ), JSON.stringify( site, null, 2 ) );
	return site;
}
