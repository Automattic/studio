import { afterEach, expect, it, vi } from 'vitest';
import { createSiteChatRuntime } from '../chat-agent';

afterEach( () => {
	vi.unstubAllGlobals();
} );

const frame = ( result: object ) =>
	`data: ${ JSON.stringify( { jsonrpc: '2.0', id: 1, result } ) }\n\n`;

it( 'streams a site agent’s A2A reply as attributed events and keeps the chat’s context', async () => {
	const fetchMock = vi.fn(
		async () =>
			new Response(
				frame( {
					kind: 'artifact-update',
					taskId: 'task-1',
					artifact: { artifactId: 'reply', parts: [ { kind: 'text', text: 'Renamed ' } ] },
				} ) +
					frame( {
						kind: 'artifact-update',
						taskId: 'task-1',
						append: true,
						lastChunk: true,
						artifact: { artifactId: 'reply', parts: [ { kind: 'text', text: 'the site.' } ] },
					} ) +
					frame( {
						kind: 'status-update',
						taskId: 'task-1',
						status: { state: 'completed' },
						final: true,
					} )
			)
	);
	vi.stubGlobal( 'fetch', fetchMock );
	const runtime = createSiteChatRuntime();
	const [ member ] = runtime.listAgents( {
		siteId: 'wpcom:123',
		agents: [ { id: 'site-agent', name: 'Site agent' } ],
	} );
	const person = { id: 'person:wpcom:7', kind: 'person' as const, name: 'Ana' };
	const studio = { id: 'agent:studio', kind: 'agent' as const, name: 'WordPress Studio' };
	const events: { type: string; message?: object }[] = [];
	const appended: object[] = [];
	const result = await runtime.runTurn( member, {
		sessionId: 'chat-1',
		entries: [
			{
				type: 'message',
				message: {
					role: 'assistant',
					content: [ { type: 'text', text: 'I drafted a title.' } ],
					author: studio,
					inReplyTo: 'turn-1',
				},
			} as never,
		],
		prompt: 'Rename the site',
		author: person,
		inReplyTo: 'turn-1',
		signal: new AbortController().signal,
		append: async ( entry ) => {
			appended.push( entry.message );
			return String( appended.length );
		},
		emit: ( event ) => events.push( event.message ),
		host: { getToken: async () => 'token' },
	} );

	expect( result ).toMatchObject( { status: 'success', mentions: [] } );
	const [ url, init ] = fetchMock.mock.calls[ 0 ] as unknown as [ string, RequestInit ];
	expect( url ).toBe( 'https://public-api.wordpress.com/wpcom/v2/sites/123/ai/agent/site-agent' );
	const { message } = JSON.parse( String( init.body ) ).params;
	expect( message.contextId ).toBe( 'chat-1' );
	expect( message.parts[ 0 ].text ).toContain( '[WordPress Studio]: I drafted a title.' );
	expect( events.map( ( event ) => event.type ) ).toEqual( [
		'agent_start',
		'turn_start',
		'message_start',
		'message_update',
		'message_update',
		'message_update',
		'message_update',
		'message_end',
		'turn_end',
		'agent_end',
	] );
	const author = { id: member.id, kind: 'agent', name: 'Site agent' };
	expect( events.find( ( event ) => event.type === 'message_update' )?.message ).toMatchObject( {
		author,
		inReplyTo: 'turn-1',
	} );
	// The prompt was already recorded by the Studio agent's reply to it.
	expect( appended ).toEqual( [
		expect.objectContaining( {
			role: 'assistant',
			author,
			inReplyTo: 'turn-1',
			content: [ { type: 'text', text: 'Renamed the site.' } ],
		} ),
	] );
} );
