// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { conversationCases } from '../../a2a/tests/conversation-cases';
import { resolveSiteAgentAuth } from '../agent';
import { getSiteConversation, listSiteConversations } from '../conversations';

vi.mock( '../agent', () => ( { resolveSiteAgentAuth: vi.fn() } ) );

const endpoint = 'https://acme.test/wp-json/agents-api/v1/agent/editor/a2a';
const id = 'deploy@acme.test:/srv/site';

afterEach( () => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
} );

it.each( conversationCases )( 'SSH ListTasks: $name', async ( testCase ) => {
	const { contextId, params, reply, expected } = testCase;
	const signal = new AbortController().signal;
	const refreshHeaders = vi.fn( async () => ( { Authorization: 'Basic fresh' } ) );
	vi.mocked( resolveSiteAgentAuth ).mockResolvedValueOnce( {
		endpoint,
		headers: { Authorization: 'Basic cached' },
		refreshHeaders,
		redirect: 'error',
	} );
	const fetchMock = vi.fn< typeof fetch >( async ( _url, request ) => {
		const { id: requestId } = JSON.parse( String( request?.body ) );
		return Response.json( { jsonrpc: '2.0', id: requestId, ...reply } );
	} );
	// Exercise the same credential refresh as a chat while retrying a history read.
	const retry = !! contextId && !! reply.result;
	if ( retry ) fetchMock.mockResolvedValueOnce( new Response( null, { status: 401 } ) );
	vi.stubGlobal( 'fetch', fetchMock );

	const result = contextId
		? await getSiteConversation( id, contextId, signal )
		: await listSiteConversations( id, signal );

	expect( result ).toEqual( expected );
	expect( resolveSiteAgentAuth ).toHaveBeenCalledExactlyOnceWith( id, { signal } );
	expect( fetchMock ).toHaveBeenCalledTimes( retry ? 2 : 1 );
	if ( retry ) {
		expect( refreshHeaders ).toHaveBeenCalledExactlyOnceWith( signal );
		expect( fetchMock.mock.calls[ 1 ][ 1 ]?.body ).toBe( fetchMock.mock.calls[ 0 ][ 1 ]?.body );
	} else {
		expect( refreshHeaders ).not.toHaveBeenCalled();
	}
	for ( const [ index, [ url, request ] ] of fetchMock.mock.calls.entries() ) {
		expect( url ).toBe( endpoint );
		expect( request ).toMatchObject( { method: 'POST', redirect: 'error', signal } );
		const headers = new Headers( request?.headers );
		expect( headers.get( 'Authorization' ) ).toBe( index === 0 ? 'Basic cached' : 'Basic fresh' );
		expect( headers.get( 'Content-Type' ) ).toBe( 'application/json' );
		expect( headers.get( 'Accept' ) ).toBe( 'application/json' );
		expect( JSON.parse( String( request?.body ) ) ).toEqual( {
			jsonrpc: '2.0',
			id: expect.any( String ),
			method: 'ListTasks',
			params,
		} );
	}
} );
