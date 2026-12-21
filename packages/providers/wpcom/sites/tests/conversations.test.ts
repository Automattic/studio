// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { conversationCases } from '../../../a2a/tests/conversation-cases';
import {
	claimSiteRuntimeTurn,
	getSiteConversation,
	listSiteConversationMembers,
	listSiteConversations,
	updateSiteConversationMember,
	writeSiteRuntimeReply,
} from '../../browser';

const auth = { token: 'test-token', blogId: 123 };

afterEach( () => vi.unstubAllGlobals() );

it( 'runs member abilities through the authenticated WordPress REST proxy', async () => {
	const request = vi
		.fn< typeof fetch >()
		.mockResolvedValueOnce(
			Response.json( { members: [ { member: 'agent:editor', policy: { respond: 'always' } } ] } )
		)
		.mockResolvedValueOnce(
			Response.json( { code: 'agents_member_store_disabled' }, { status: 501 } )
		);
	vi.stubGlobal( 'fetch', request );
	await expect( listSiteConversationMembers( auth, 'context' ) ).resolves.toMatchObject( {
		members: [ { member: 'agent:editor', policy: 'always' } ],
	} );
	await expect(
		updateSiteConversationMember( auth, 'context', 'agent:editor', 'never' )
	).resolves.toBe( false );
	const [ [ readUrl, read ], [ writeUrl, write ] ] = request.mock.calls;
	expect( new URL( String( readUrl ) ).searchParams.get( 'input[scope][id]' ) ).toBe( 'context' );
	expect( read ).toMatchObject( {
		method: 'GET',
		headers: { Authorization: 'Bearer test-token' },
		redirect: 'error',
	} );
	expect( writeUrl ).toBe(
		'https://public-api.wordpress.com/wp/v2/sites/123/wp-abilities/v1/abilities/agents/update-member/run'
	);
	expect( JSON.parse( String( write?.body ) ) ).toMatchObject( {
		input: { member: 'agent:editor', operation: 'set', policy: { respond: 'never' } },
	} );
} );

it( 'claims runtime turns through the authenticated WordPress REST proxy', async () => {
	const request = vi.fn< typeof fetch >().mockResolvedValue( Response.json( { status: 'empty' } ) );
	vi.stubGlobal( 'fetch', request );
	await expect( claimSiteRuntimeTurn( auth, 'user-1-studio-me', 25 ) ).resolves.toBeNull();
	const [ url, init ] = request.mock.calls[ 0 ];
	expect( url ).toBe(
		'https://public-api.wordpress.com/wp/v2/sites/123/wp-abilities/v1/abilities/wp-coding-agents/claim-runtime-turn/run'
	);
	expect( init ).toMatchObject( {
		method: 'POST',
		headers: { Authorization: 'Bearer test-token' },
		redirect: 'error',
	} );
	expect( JSON.parse( String( init?.body ) ) ).toEqual( {
		input: { runtime_id: 'user-1-studio-me', wait_seconds: 25 },
	} );
} );

it( 'finishes the run with DELETE, as the Abilities REST API requires for set-chat-run-status', async () => {
	const request = vi.fn< typeof fetch >().mockResolvedValue( Response.json( {} ) );
	vi.stubGlobal( 'fetch', request );
	await writeSiteRuntimeReply(
		auth,
		{
			claimId: 7,
			leaseToken: 'lease',
			attempts: 1,
			message: 'hi',
			conversationId: 'session-1',
			runId: 'run-1',
			claimToken: 'claim-token',
			workspace: { workspace_type: 'site', workspace_id: '1' },
			history: [],
		},
		{ content: 'Two sites.', status: 'completed' }
	);
	const [ [ appendUrl, append ], [ statusUrl, status ] ] = request.mock.calls;
	expect( appendUrl ).toContain( '/agents/append-chat-run-messages/run' );
	expect( append?.method ).toBe( 'POST' );
	expect( status ).toMatchObject( { method: 'DELETE', body: undefined } );
	const query = new URL( String( statusUrl ) ).searchParams;
	expect( Object.fromEntries( query ) ).toEqual( {
		'input[run_id]': 'run-1',
		'input[claim_token]': 'claim-token',
		'input[workspace][workspace_type]': 'site',
		'input[workspace][workspace_id]': '1',
		'input[status]': 'completed',
	} );
} );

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
