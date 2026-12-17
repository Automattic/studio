import { sitePageUrl } from '@studio/agent/core/page-urls';
import {
	pageBrowser,
	pageBrowserCheck,
	pageStatus,
	type PageSignIn,
} from '@studio/agent/core/pages';
import { VIEWPORTS } from '@studio/agent/core/tools/screenshot-helpers';

interface Shift {
	time: number;
	value: number;
	elements: string[];
}

interface Paints {
	fcp: number | null;
	lcp: number | null;
	lcpElement?: {
		selector?: string;
		url?: string;
		loading?: string;
		fetchPriority?: string;
	};
	shifts: Shift[] | null;
}

type AuditWindow = Window & { __auditMetrics?: Paints };

// These two functions run in the page. Keep them independent of module scope.
function observerSetupScript() {
	const supported = window.PerformanceObserver?.supportedEntryTypes ?? [];
	const audit: Paints = {
		lcp: null,
		fcp: null,
		shifts: supported.includes( 'layout-shift' ) ? [] : null,
	};
	( window as AuditWindow ).__auditMetrics = audit;
	performance.setResourceTimingBufferSize( 2000 );

	function selector( node: Node | null ) {
		if ( ! ( node instanceof Element ) ) {
			return '';
		}
		if ( node.id ) {
			return '#' + CSS.escape( node.id );
		}
		return (
			node.localName +
			Array.from( node.classList )
				.slice( 0, 3 )
				.map( ( name ) => '.' + CSS.escape( name ) )
				.join( '' )
		);
	}

	if ( supported.includes( 'largest-contentful-paint' ) ) {
		new PerformanceObserver( ( list ) => {
			for ( const item of list.getEntries() ) {
				const entry = item as PerformanceEntry & { element: Element | null; url: string };
				const image = entry.element instanceof HTMLImageElement ? entry.element : undefined;
				const url = entry.url || image?.currentSrc;
				audit.lcp = Math.round( entry.startTime );
				audit.lcpElement = {
					selector: selector( entry.element ) || undefined,
					url: url && /^https?:/.test( url ) ? url.split( /[?#]/ )[ 0 ] : undefined,
					loading: image?.loading,
					fetchPriority: image?.fetchPriority,
				};
			}
		} ).observe( { type: 'largest-contentful-paint', buffered: true } );
	}
	if ( audit.shifts ) {
		new PerformanceObserver( ( list ) => {
			for ( const item of list.getEntries() ) {
				const entry = item as PerformanceEntry & {
					hadRecentInput: boolean;
					value: number;
					sources?: { node: Node | null }[];
				};
				if ( ! entry.hadRecentInput ) {
					audit.shifts?.push( {
						time: entry.startTime,
						value: entry.value,
						elements: ( entry.sources ?? [] )
							.map( ( source ) => selector( source.node ) )
							.filter( Boolean ),
					} );
				}
			}
		} ).observe( { type: 'layout-shift', buffered: true } );
	}
	if ( supported.includes( 'paint' ) ) {
		new PerformanceObserver( ( list ) => {
			for ( const entry of list.getEntriesByName( 'first-contentful-paint' ) ) {
				audit.fcp = Math.round( entry.startTime );
			}
		} ).observe( { type: 'paint', buffered: true } );
	}
}

function collectMetricsScript() {
	const audit = ( window as AuditWindow ).__auditMetrics;
	const nav = performance.getEntriesByType( 'navigation' )[ 0 ] as
		| PerformanceNavigationTiming
		| undefined;
	const links = new Map(
		Array.from(
			document.querySelectorAll< HTMLLinkElement >( 'link[href]' ),
			( link ) => [ link.href, link.relList.contains( 'stylesheet' ) ? 'style' : link.as ] as const
		)
	);
	const resources = (
		performance.getEntriesByType( 'resource' ) as PerformanceResourceTiming[]
	 ).map( ( res ) => ( {
		url: res.name,
		initiator: links.get( res.name ) || res.initiatorType,
		bytes: res.transferSize || res.encodedBodySize || 0,
		durationMs: Math.round( res.duration ),
		blocking: ( res as PerformanceResourceTiming & { renderBlockingStatus?: string } )
			.renderBlockingStatus,
	} ) );
	return {
		origin: location.origin,
		ttfb: nav?.responseStart ? Math.round( nav.responseStart - nav.startTime ) : null,
		documentBytes: nav?.transferSize || nav?.encodedBodySize || 0,
		domElements: document.querySelectorAll( '*' ).length,
		fcp: audit?.fcp ?? null,
		lcp: audit?.lcp ?? null,
		lcpElement: audit?.lcpElement,
		shifts: audit?.shifts ?? null,
		resources,
	};
}

type Sample = ReturnType< typeof collectMetricsScript >;

function categorize( initiator: string, path: string ) {
	if ( initiator === 'script' || /\.m?js$/i.test( path ) ) {
		return 'scripts';
	}
	if ( initiator === 'style' || /\.css$/i.test( path ) ) {
		return 'stylesheets';
	}
	if ( initiator === 'font' || /\.(woff2?|ttf|otf|eot)$/i.test( path ) ) {
		return 'fonts';
	}
	if (
		initiator === 'img' ||
		initiator === 'image' ||
		/\.(png|jpe?g|gif|svg|webp|avif|ico)$/i.test( path )
	) {
		return 'images';
	}
	return 'other';
}

// CLS uses the worst burst of shifts, with gaps under 1s and a total span under 5s.
function layoutStability( shifts: Shift[] | null ) {
	if ( ! shifts ) {
		return { cls: null, layoutShifts: [] };
	}
	let worst = { score: 0, entries: [] as Shift[] };
	let current = { score: 0, entries: [] as Shift[] };
	for ( const shift of shifts ) {
		const entries = current.entries;
		const last = entries.at( -1 );
		if ( last && ( shift.time - last.time >= 1000 || shift.time - entries[ 0 ].time >= 5000 ) ) {
			current = { score: 0, entries: [] };
		}
		current.entries.push( shift );
		current.score += shift.value;
		if ( current.score > worst.score ) {
			worst = current;
		}
	}
	return {
		cls: Math.round( worst.score * 1000 ) / 1000,
		layoutShifts: worst.entries.sort( ( a, b ) => b.value - a.value ).slice( 0, 5 ),
	};
}

export function summarizePerformance( {
	resources,
	origin,
	documentBytes,
	shifts,
	...timings
}: Sample ) {
	const scripts = { count: 0, totalBytes: 0, urls: [] as string[] };
	const stylesheets = { count: 0, totalBytes: 0, urls: [] as string[] };
	const images = { count: 0, totalBytes: 0 };
	const fonts = { count: 0, totalBytes: 0 };
	const groups = { scripts, stylesheets, images, fonts };
	let pageWeightBytes = documentBytes;
	const thirdParties = new Set< string >();
	const assets = resources.map( ( res ) => {
		const url = new URL( res.url, origin );
		const type = categorize( res.initiator, url.pathname );
		if ( type !== 'other' ) {
			groups[ type ].count++;
			groups[ type ].totalBytes += res.bytes;
		}
		pageWeightBytes += res.bytes;
		if ( url.origin !== origin && url.origin !== 'null' ) {
			thirdParties.add( url.origin );
		}
		return {
			url: url.origin === 'null' ? url.protocol : url.origin + url.pathname,
			type,
			bytes: res.bytes,
			durationMs: res.durationMs,
			owner: url.pathname.match( /\/wp-content\/((?:plugins|mu-plugins|themes)\/[^/]+)/ )?.[ 1 ],
			blocking: res.blocking === undefined ? null : res.blocking === 'blocking',
		};
	} );
	const slowest = assets.sort( ( a, b ) => b.durationMs - a.durationMs );
	const blocking = slowest.filter( ( asset ) => asset.blocking ).slice( 0, 10 );
	const largest = [ ...assets ].sort( ( a, b ) => b.bytes - a.bytes );
	for ( const asset of largest ) {
		if ( asset.type === 'scripts' || asset.type === 'stylesheets' ) {
			const { urls } = groups[ asset.type ];
			if ( urls.length < 20 ) {
				urls.push( asset.url );
			}
		}
	}
	return {
		...timings,
		...layoutStability( shifts ),
		...groups,
		totalRequests: resources.length + 1,
		pageWeightBytes,
		thirdPartyOrigins: [ ...thirdParties ].slice( 0, 10 ),
		assets: [ ...new Set( [ ...blocking, ...slowest.slice( 0, 5 ), ...largest.slice( 0, 5 ) ] ) ],
	};
}

export interface AuditResult {
	url: string;
	viewport: keyof typeof VIEWPORTS;
	timestamp: string;
	metrics: ReturnType< typeof summarizePerformance > | null;
	error?: string;
}

export async function auditPerformance(
	siteUrl: string,
	urlPath = '/',
	{
		signIn = true,
		siteCertificate = true,
		viewport = 'desktop',
	}: {
		signIn?: PageSignIn;
		siteCertificate?: boolean;
		viewport?: keyof typeof VIEWPORTS;
	} = {}
): Promise< AuditResult > {
	const url = sitePageUrl( siteUrl, urlPath );
	const run = { url, viewport, timestamp: new Date().toISOString() };
	try {
		const page = await pageBrowser().open(
			{ url, signIn: urlPath.startsWith( '/wp-admin' ) && signIn },
			{ viewport: VIEWPORTS[ viewport ], initScript: observerSetupScript, siteCertificate }
		);
		try {
			const status = pageStatus( page );
			if ( status >= 400 ) {
				throw new Error( 'HTTP ' + status );
			}
			if ( pageBrowserCheck( page ) ) {
				throw new Error( 'The site is showing a browser check.' );
			}
			// Include late paints and shifts without waiting indefinitely for analytics traffic.
			await new Promise( ( resolve ) => setTimeout( resolve, 2000 ) );
			return {
				...run,
				metrics: summarizePerformance( await page.evaluate( collectMetricsScript ) ),
			};
		} finally {
			await page.close();
		}
	} catch ( error ) {
		return {
			...run,
			metrics: null,
			error: error instanceof Error ? error.message : String( error ),
		};
	}
}
