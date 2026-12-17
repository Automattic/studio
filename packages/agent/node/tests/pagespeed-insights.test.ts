import { afterEach, expect, it, vi } from 'vitest';
import { resolveConversationTools, resolveExternalTools } from '@studio/agent/node/tools';
import { createFakeHost } from './fake-host';
import type { AskUserHandler } from '@studio/agent/core/types';

const lookup = vi.hoisted( () => vi.fn() );
vi.mock( 'node:dns/promises', () => ( { lookup } ) );

const host = createFakeHost();
const getTool = ( onAskUser?: AskUserHandler, unattended = false ) =>
	resolveConversationTools( host, {
		onAskUser,
		unattended,
		autoMode: true,
		tracks: {} as never,
	} ).find( ( tool ) => tool.name === 'pagespeed_insights' );

const url = 'https://example.org/blog/';
const approve: AskUserHandler = async ( [ card ] ) => ( { [ card.question ]: 'Allow once' } );
afterEach( () => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.resetAllMocks();
} );

it( 'requires an interactive conversation', () => {
	expect( getTool() ).toBeUndefined();
	expect( getTool( approve, true ) ).toBeUndefined();
	expect(
		resolveExternalTools( host ).some( ( tool ) => tool.name === 'pagespeed_insights' )
	).toBe( false );
} );

it.each( [ 'Decline', '', 'yes', 'Approve' ] )(
	'does not send on "%s" even with auto approvals',
	async ( answer ) => {
		const request = vi.fn();
		vi.stubGlobal( 'fetch', request );
		const tool = getTool( async ( [ card ] ) => ( { [ card.question ]: answer } ) );
		await tool!.rawHandler( { url } as never );
		expect( lookup ).not.toHaveBeenCalled();
		expect( request ).not.toHaveBeenCalled();
	}
);

it.each( [
	'http://localhost/',
	'https://site.local/',
	'http://127.0.0.1/',
	'https://user:pass@example.org/',
	url + '?token=abc',
	url + 'wp-admin/',
] )( 'refuses %s', async ( address ) => {
	const ask = vi.fn( approve );
	await expect( getTool( ask )!.rawHandler( { url: address } as never ) ).rejects.toThrow();
	expect( ask ).not.toHaveBeenCalled();
} );

it( 'does not disclose a domain resolving to a private address', async () => {
	lookup.mockResolvedValue( [ { address: '192.168.0.8', family: 4 } ] );
	vi.stubGlobal( 'fetch', vi.fn() );
	await expect( getTool( approve )!.rawHandler( { url } as never ) ).rejects.toThrow(
		/publicly resolvable/
	);
	expect( fetch ).not.toHaveBeenCalled();
} );

it( 'asks for the exact page every time and retains a successful report on partial failure', async () => {
	lookup.mockResolvedValue( [ { address: '8.8.8.8', family: 4 } ] );
	vi.stubEnv( 'STUDIO_PAGESPEED_API_KEY', 'test-key' );
	const ask = vi.fn( approve ).mockResolvedValueOnce( {} );
	const request = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json( {
				lighthouseResult: {
					categories: { performance: { score: 0.87 } },
					audits: {
						'largest-contentful-paint': { numericValue: 2800 },
						'render-blocking-insight': {
							title: 'Blocking requests',
							score: 0,
							details: { items: [ { url: 'https://example.org/style.css?ver=42' } ] },
						},
					},
				},
			} )
		)
		.mockResolvedValueOnce( new Response( null, { status: 429 } ) );
	vi.stubGlobal( 'fetch', request );
	const tool = getTool( ask )!;
	await tool.rawHandler( { url } as never );
	expect( request ).not.toHaveBeenCalled();
	const result = await tool.rawHandler( { url } as never );
	expect( ask ).toHaveBeenCalledTimes( 2 );
	for ( const [ endpoint, init ] of request.mock.calls ) {
		expect( endpoint.origin ).toBe( 'https://www.googleapis.com' );
		expect( init.headers ).toEqual( { 'X-Goog-Api-Key': 'test-key' } );
		expect( endpoint.href ).not.toContain( 'test-key' );
	}
	expect( JSON.stringify( result ) ).not.toContain( 'test-key' );
	expect( ask.mock.calls[ 1 ][ 0 ][ 0 ].confirmation?.details ).toContain( url );
	expect(
		request.mock.calls.map( ( [ endpoint ] ) => Object.fromEntries( endpoint.searchParams ) )
	).toEqual( [
		{ url, strategy: 'mobile' },
		{ url, strategy: 'desktop' },
	] );
	const [ block ] = result.content;
	if ( block.type !== 'text' ) throw new Error( 'Expected a report' );
	expect( JSON.parse( block.text ) ).toMatchObject( {
		mobile: {
			score: 87,
			lcpMs: 2800,
			opportunities: [ { resources: [ 'https://example.org/style.css' ] } ],
		},
		desktop: { error: expect.stringContaining( '429' ) },
	} );
} );
