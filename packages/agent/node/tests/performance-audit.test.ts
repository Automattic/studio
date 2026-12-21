import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { pageBrowser } from '@studio/agent/core/pages';
import { auditPerformance, summarizePerformance } from '@studio/agent/core/performance-audit';
import { resolveStudioTools } from '@studio/agent/node/tools';
import { createFakeHost } from './fake-host';

const sample = {
	origin: 'https://example.org',
	ttfb: 30,
	fcp: null,
	lcp: null,
	lcpElement: undefined,
	shifts: null,
	documentBytes: 500,
	domElements: 20,
	resources: [],
};

describe( 'page load diagnostics', () => {
	it( 'keeps unsupported timings separate from a stable page', () => {
		expect( summarizePerformance( sample ) ).toMatchObject( { lcp: null, fcp: null, cls: null } );
		expect( summarizePerformance( { ...sample, shifts: [] } ).cls ).toBe( 0 );
	} );

	it( 'reports only the worst layout shift window, breaking at 1s gaps and 5s duration', () => {
		const shifts = [ 0, 1000, 1900, 2800, 3700, 4600, 5500, 6000 ].map( ( time ) => ( {
			time,
			value: time === 1000 ? 0.1 : 0.01,
			elements: [ '#hero' ],
		} ) );
		const result = summarizePerformance( { ...sample, shifts } );
		expect( result.cls ).toBe( 0.15 );
		expect( result.layoutShifts ).toHaveLength( 5 );
		expect( result.layoutShifts[ 0 ] ).toEqual( shifts[ 1 ] );
	} );

	it( 'separates preloads and CSS subresources from styles and identifies blocking owners', () => {
		const entry = { bytes: 50, durationMs: 200, blocking: 'non-blocking', initiator: 'link' };
		const result = summarizePerformance( {
			...sample,
			resources: [
				{
					...entry,
					url: 'https://example.org/wp-content/themes/story/main.css?ver=2',
					blocking: 'blocking',
				},
				{ ...entry, url: 'https://example.org/wp-content/plugins/cart/view.js?v=2' },
				{ ...entry, url: 'https://static.example.org/hero.webp?x=4' },
				{ ...entry, url: 'https://example.org/font.woff2', initiator: 'css' },
				{ ...entry, url: 'https://example.org/banner', initiator: 'image' },
			],
		} );
		expect( result ).toMatchObject( {
			pageWeightBytes: 750,
			totalRequests: 6,
			scripts: { count: 1 },
			stylesheets: { count: 1 },
			images: { count: 2 },
			fonts: { count: 1 },
			thirdPartyOrigins: [ 'https://static.example.org' ],
		} );
		expect( result.assets[ 0 ] ).toMatchObject( { blocking: true, owner: 'themes/story' } );
		expect( result.assets[ 1 ] ).toMatchObject( { owner: 'plugins/cart', durationMs: 200 } );
	} );
} );

describe( 'need_for_speed', () => {
	afterEach( () => vi.restoreAllMocks() );
	const run = async ( viewport?: string ) => {
		const tool = resolveStudioTools( createFakeHost() ).find(
			( entry ) => entry.name === 'need_for_speed'
		)!;
		const result = await tool.rawHandler( { nameOrPath: 'My Site', viewport } as never );
		const block = result.content[ 0 ];
		if ( block.type !== 'text' ) throw new Error( 'Expected JSON' );
		return JSON.parse( block.text );
	};
	const desktop = {
		url: 'http://localhost:8888/',
		timestamp: 'now',
		viewport: 'desktop' as const,
		metrics: summarizePerformance( sample ),
	};

	it( 'keeps the single desktop result by default', async () => {
		const job = vi.spyOn( pageJobs, 'auditPerformance' ).mockResolvedValue( desktop );
		expect( await run() ).toMatchObject( { viewport: 'desktop', metrics: { ttfb: 30 } } );
		expect( job ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'retains the other viewport when one browser job fails', async () => {
		vi.spyOn( pageJobs, 'auditPerformance' )
			.mockRejectedValueOnce( new Error( 'Timed out' ) )
			.mockResolvedValueOnce( desktop );
		expect( await run( 'all' ) ).toMatchObject( {
			mobile: { error: 'Timed out' },
			desktop: { metrics: { ttfb: 30 } },
		} );
	} );
} );

it( 'captures the final LCP candidate and ignores user-initiated shifts', async () => {
	const image = document.createElement( 'img' );
	image.id = 'cover';
	image.loading = 'eager';
	image.fetchPriority = 'high';
	const entries = {
		'largest-contentful-paint': [
			{ startTime: 5, element: document.body },
			{ startTime: 600, element: image, url: 'https://example.org/hero.jpg' },
		],
		'layout-shift': [
			{ startTime: 200, hadRecentInput: true, value: 0.9 },
			{ startTime: 500, value: 0.1, sources: [ { node: image } ] },
		],
	};
	class Observer {
		static supportedEntryTypes = Object.keys( entries );
		constructor( private callback: ( list: { getEntries: () => unknown[] } ) => void ) {}
		observe( { type }: { type: keyof typeof entries } ) {
			this.callback( { getEntries: () => entries[ type ] } );
		}
	}
	vi.useFakeTimers();
	vi.stubGlobal( 'CSS', { escape: ( value: string ) => value } );
	vi.stubGlobal( 'PerformanceObserver', Observer );
	vi.stubGlobal( 'performance', {
		setResourceTimingBufferSize: vi.fn(),
		getEntriesByType: () => [],
	} );
	const open = vi.spyOn( pageBrowser(), 'open' ).mockImplementation( async ( _, options ) => {
		options?.initScript?.();
		return { evaluate: ( fn: () => unknown ) => fn(), close: vi.fn() } as never;
	} );
	try {
		const pending = auditPerformance( 'https://example.org', '/', { viewport: 'mobile' } );
		await vi.runAllTimersAsync();
		const result = await pending;
		expect( result.error ).toBeUndefined();
		expect( open.mock.calls[ 0 ][ 1 ]?.viewport ).toEqual( { width: 390, height: 844 } );
		expect( result.metrics ).toMatchObject( {
			lcp: 600,
			lcpElement: {
				selector: '#cover',
				url: 'https://example.org/hero.jpg',
				loading: 'eager',
				fetchPriority: 'high',
			},
			cls: 0.1,
			layoutShifts: [ { time: 500, elements: [ '#cover' ] } ],
		} );
	} finally {
		open.mockRestore();
		Reflect.deleteProperty( window, '__auditMetrics' );
		vi.unstubAllGlobals();
		vi.useRealTimers();
	}
} );
