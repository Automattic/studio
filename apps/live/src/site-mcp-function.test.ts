import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from './site-mcp-function';

const request = vi.fn< typeof fetch >();

function call( body: object, authorization = 'Bearer test' ) {
	return POST(
		new Request( 'https://example.test/site-mcp', {
			method: 'POST',
			headers: { authorization },
			body: JSON.stringify( body ),
		} )
	);
}

const mcp = {
	siteId: 42,
	kind: 'mcp',
	user: 'admin',
	password: 'abcd efgh',
	body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
	sessionId: 'session-1',
	protocolVersion: '2025-11-25',
};

beforeEach( () => {
	request.mockReset();
	vi.stubGlobal( 'fetch', request );
} );
afterEach( () => vi.unstubAllGlobals() );

it( 'posts to the MCP server of the site WordPress.com gives the account, with its session', async () => {
	request
		.mockResolvedValueOnce( Response.json( { ID: 42, URL: 'https://bakery.example/' } ) )
		.mockResolvedValueOnce(
			new Response( 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}\n\n', {
				headers: { 'Mcp-Session-Id': 'session-2' },
			} )
		);

	const response = await call( mcp );

	expect( await response.json() ).toEqual( {
		status: 200,
		sessionId: 'session-2',
		body: { jsonrpc: '2.0', id: 1, result: { tools: [] } },
	} );
	expect( request.mock.calls[ 0 ][ 0 ] ).toBe(
		'https://public-api.wordpress.com/rest/v1.1/sites/42?fields=ID,URL'
	);
	const [ url, init ] = request.mock.calls[ 1 ];
	expect( String( url ) ).toBe(
		'https://bakery.example/?rest_route=%2Fmcp%2Fmcp-adapter-default-server'
	);
	expect( init ).toMatchObject( {
		method: 'POST',
		headers: {
			Authorization: `Basic ${ btoa( 'admin:abcd efgh' ) }`,
			'Mcp-Session-Id': 'session-1',
			'MCP-Protocol-Version': '2025-11-25',
		},
	} );
} );

it( 'calls a REST route of the site, with its query', async () => {
	request
		.mockResolvedValueOnce( Response.json( { URL: 'https://bakery.example' } ) )
		.mockResolvedValueOnce( Response.json( [ { id: 1 } ], { status: 200 } ) );

	await call( {
		...mcp,
		kind: 'rest',
		method: 'GET',
		path: 'code-snippets/v1/snippets?per_page=5',
	} );

	expect( String( request.mock.calls[ 1 ][ 0 ] ) ).toBe(
		'https://bakery.example/?rest_route=%2Fcode-snippets%2Fv1%2Fsnippets&per_page=5'
	);
	expect( request.mock.calls[ 1 ][ 1 ]?.body ).toBeUndefined();
} );

it( 'reaches no site the account can’t see', async () => {
	request.mockResolvedValueOnce( new Response( null, { status: 403 } ) );
	const response = await call( mcp );
	expect( response.status ).toBe( 403 );
	expect( request ).toHaveBeenCalledTimes( 1 );
} );

it( 'turns away requests without a sign-in or with a path outside the REST API', async () => {
	expect( ( await call( mcp, '' ) ).status ).toBe( 401 );
	expect( ( await call( { ...mcp, kind: 'rest', path: '../wp-config.php' } ) ).status ).toBe( 400 );
	expect( ( await call( { ...mcp, kind: 'rest', path: 'https://evil.example/' } ) ).status ).toBe(
		400
	);
	expect( request ).not.toHaveBeenCalled();
} );
