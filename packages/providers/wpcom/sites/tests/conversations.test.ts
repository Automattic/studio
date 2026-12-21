// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { conversationCases } from '../../../a2a/tests/conversation-cases';
import { getSiteConversation, listSiteConversations } from '../../browser';

const auth = { token: 'test-token', blogId: 123 };

afterEach( () => vi.unstubAllGlobals() );

it.each( conversationCases )( 'WordPress.com ListTasks: $name', async ( testCase ) => {
	const { contextId, params, reply, expected } = testCase;
	const signal = new AbortController().signal;
	const fetchMock = vi.fn< typeof fetch >( async ( _url, request ) => {
		const { id } = JSON.parse( String( request?.body ) );
		return Response.json( { jsonrpc: '2.0', id, ...reply } );
	} );
	vi.stubGlobal( 'fetch', fetchMock );

	const result = contextId
		? await getSiteConversation( auth, contextId, signal )
		: await listSiteConversations( auth, signal );

	expect( result ).toEqual( expected );
	expect( fetchMock ).toHaveBeenCalledExactlyOnceWith(
		'https://public-api.wordpress.com/wpcom/v2/sites/123/ai/agent/site-agent',
		expect.objectContaining( { method: 'POST', redirect: 'error', signal } )
	);
	const request = fetchMock.mock.calls[ 0 ][ 1 ];
	const headers = new Headers( request?.headers );
	expect( headers.get( 'Authorization' ) ).toBe( 'Bearer test-token' );
	expect( headers.get( 'Content-Type' ) ).toBe( 'application/json' );
	expect( headers.get( 'Accept' ) ).toBe( 'application/json' );
	expect( JSON.parse( String( request?.body ) ) ).toEqual( {
		jsonrpc: '2.0',
		id: expect.any( String ),
		method: 'ListTasks',
		params,
	} );
} );
