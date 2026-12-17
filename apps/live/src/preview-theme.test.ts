import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activatePreviewTheme } from './preview-theme';
import { POST } from './preview-theme-function';

const originId = 'cloud:9f9025a8-9d27-4ed5-8fa2-eb6dddcda7ff';
const request = vi.fn< typeof fetch >();
const pending = () => Response.json( { preview_sites: [ { blog_id: 42, origin_id: originId } ] } );
const result = ( structuredContent: object ) =>
	Response.json( { jsonrpc: '2.0', id: 1, result: { structuredContent } } );
const catalog = () => result( { themes: [ { slug: 'pub/lather' } ] } );

function setup( siteId = 42 ) {
	return POST(
		new Request( 'https://example.test/preview-theme', {
			method: 'POST',
			headers: { authorization: 'Bearer test' },
			body: JSON.stringify( { siteId, originId, slug: 'lather' } ),
		} )
	);
}
beforeEach( () => {
	request.mockReset();
	vi.stubGlobal( 'fetch', request );
} );
afterEach( () => vi.unstubAllGlobals() );

it( 'scopes the catalog, switch and verification to the new preview and the browser account', async () => {
	request
		.mockResolvedValueOnce( pending() )
		.mockResolvedValueOnce( catalog() )
		.mockResolvedValueOnce( result( { theme_slug: 'lather' } ) )
		.mockResolvedValueOnce( result( { data: [ { stylesheet: 'lather' } ] } ) );
	expect( await ( await setup() ).json() ).toEqual( { active: 'lather' } );
	const calls = request.mock.calls.slice( 1 ).map( ( [ url, init ] ) => {
		expect( url ).toBe( 'https://public-api.wordpress.com/wpcom/v2/mcp/v3' );
		const body = JSON.parse( String( init?.body ) );
		expect( init?.headers ).toMatchObject( {
			Authorization: 'Bearer test',
			'Mcp-Method': 'tools/call',
			'Mcp-Name': body.params.name,
			'Mcp-Protocol-Version': body.params._meta[ 'io.modelcontextprotocol/protocolVersion' ],
		} );
		expect( body.params.arguments.wpcom_site ).toBe( '42' );
		return body.params;
	} );
	expect( calls.map( ( c ) => c.name ) ).toEqual( [
		'wpcom-get-themes',
		'wpcom-switch-theme',
		'wpcom-theme-active',
	] );
	expect( calls[ 1 ].arguments.theme_slug ).toBe( 'pub/lather' );
} );

it( 'rejects a different site before calling MCP', async () => {
	request.mockResolvedValueOnce( pending() );
	expect( ( await setup( 43 ) ).status ).toBe( 403 );
	expect( request ).toHaveBeenCalledOnce();
} );

it( 'does not install a paid theme or accept a partial match', async () => {
	request
		.mockResolvedValueOnce( pending() )
		.mockResolvedValueOnce(
			result( {
				themes: [ { slug: 'pub/lather-plus' }, { slug: 'pub/lather', requires_purchase: true } ],
			} )
		);
	expect( ( await setup() ).status ).toBe( 422 );
	expect( request ).toHaveBeenCalledTimes( 2 );
} );

it( 'surfaces an MCP denial without retrying or falling back to REST', async () => {
	request
		.mockResolvedValueOnce( pending() )
		.mockResolvedValueOnce( catalog() )
		.mockResolvedValueOnce(
			Response.json( {
				result: { isError: true, content: [ { type: 'text', text: 'Theme switching disabled' } ] },
			} )
		);
	expect( await ( await setup() ).json() ).toEqual( { error: 'Theme switching disabled' } );
	expect( request ).toHaveBeenCalledTimes( 3 );
} );

it( 'requires the active theme to match', async () => {
	request
		.mockResolvedValueOnce( pending() )
		.mockResolvedValueOnce( catalog() )
		.mockResolvedValueOnce( result( {} ) )
		.mockResolvedValueOnce( result( { data: [ { stylesheet: 'twentytwentyfive' } ] } ) );
	expect( ( await setup() ).status ).toBe( 422 );
} );

it( 'only sends the token to the same-origin handler and requires a verified result', async () => {
	request.mockResolvedValueOnce( Response.json( { active: 'other' } ) );
	await expect( activatePreviewTheme( 'test', 42, 'lather', originId ) ).rejects.toThrow(
		'preview was created'
	);
	expect( request ).toHaveBeenCalledWith(
		'/preview-theme',
		expect.objectContaining( {
			redirect: 'error',
			body: JSON.stringify( { siteId: 42, slug: 'lather', originId } ),
		} )
	);
} );
