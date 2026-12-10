import { describe, expect, it, vi } from 'vitest';
import { createSiteAgentConnection } from '../agent';
import type { Api, Model, TranscriptContext } from '@earendil-works/pi-ai';

// Recorded from the site agent endpoint, with identifiers replaced.
const STREAM = [
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"running","message":{"role":"agent","parts":[{"type":"progress","data":{"summary":"Looking at the homepage"}}]}},"final":false}}',
	'',
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"running","message":{"role":"agent","parts":[{"type":"text","text":"Updating the site title."}]}},"final":false}}',
	'',
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"completed","message":{"role":"agent","parts":[{"type":"text","text":"The site title is now **Corner Bakery**."}]}},"final":true}}',
	'',
	'',
].join( '\n' );

// The shape pi hands a provider's stream.
const context = {
	messages: [
		{ role: 'user', content: 'Earlier message', timestamp: 0 },
		{
			role: 'user',
			content: [
				{ type: 'text', text: 'Rename the site' },
				{ type: 'image', mimeType: 'image/png', data: 'cG5n' },
			],
			timestamp: 1,
		},
	],
} as unknown as TranscriptContext;

async function runTurn( response: Response ) {
	const fetchImpl = vi.fn( async () => response );
	const ai = createSiteAgentConnection(
		{ token: 'token', blogId: 123 },
		{ agentId: 'site-agent', sessionId: 'chat-1' },
		fetchImpl as unknown as typeof fetch
	);
	const message = await ai.stream!( ai.model as Model< Api >, context ).result();
	return { message, fetchImpl };
}

describe( 'the site agent connection', () => {
	it( 'sends the newest message under the chat id and streams the turn as one reply', async () => {
		const { message, fetchImpl } = await runTurn( new Response( STREAM ) );
		const [ url, init ] = fetchImpl.mock.calls[ 0 ] as unknown as [ string, RequestInit ];
		expect( url ).toBe( 'https://public-api.wordpress.com/wpcom/v2/sites/123/ai/agent/site-agent' );
		expect( JSON.parse( String( init.body ) ).params ).toEqual( {
			sessionId: 'chat-1',
			message: {
				role: 'user',
				parts: [
					{ type: 'text', text: 'Rename the site' },
					{
						type: 'file',
						file: { name: 'image-1', mimeType: 'image/png', uri: 'data:image/png;base64,cG5n' },
					},
				],
			},
		} );
		expect( message ).toMatchObject( {
			stopReason: 'stop',
			content: [
				{ type: 'thinking', thinking: 'Looking at the homepage' },
				{ type: 'text', text: 'Updating the site title.' },
				{ type: 'text', text: 'The site title is now **Corner Bakery**.' },
			],
		} );
	} );

	it( 'ends with the server’s error', async () => {
		const { message } = await runTurn(
			new Response(
				JSON.stringify( { code: 'agent_runtime_busy', message: 'The agent is busy.' } ),
				{ status: 429 }
			)
		);
		expect( message ).toMatchObject( { stopReason: 'error', errorMessage: 'The agent is busy.' } );
	} );
} );
