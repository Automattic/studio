import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSiteAgentConnection } from '../agent';
import type { Api, Model, TranscriptContext } from '@earendil-works/pi-ai';

afterEach( () => {
	vi.unstubAllGlobals();
} );

describe( 'the site agent connection', () => {
	it( 'runs the chat’s turn on the site’s agent over A2A', async () => {
		const final = {
			jsonrpc: '2.0',
			id: 1,
			result: {
				statusUpdate: {
					taskId: 'task-1',
					contextId: 'chat-1',
					status: {
						state: 'TASK_STATE_COMPLETED',
						message: {
							messageId: 'message-1',
							role: 'ROLE_AGENT',
							parts: [ { text: 'The site title is now **Corner Bakery**.' } ],
						},
					},
				},
			},
		};
		const fetchMock = vi.fn( async () => new Response( `data: ${ JSON.stringify( final ) }\n\n` ) );
		vi.stubGlobal( 'fetch', fetchMock );

		const ai = createSiteAgentConnection(
			{ token: 'token', blogId: 123 },
			{ agentId: 'site-agent', sessionId: 'chat-1' }
		);
		const context = {
			messages: [ { role: 'user', content: 'Rename the site', timestamp: 0 } ],
		} as unknown as TranscriptContext;
		const message = await ai.stream!( ai.model as Model< Api >, context ).result();

		const [ url, init ] = fetchMock.mock.calls[ 0 ] as unknown as [ string, RequestInit ];
		expect( url ).toBe( 'https://public-api.wordpress.com/wpcom/v2/sites/123/ai/agent/site-agent' );
		expect( new Headers( init.headers ).get( 'Authorization' ) ).toBe( 'Bearer token' );
		expect( new Headers( init.headers ).get( 'A2A-Version' ) ).toBe( '1.0' );
		expect( JSON.parse( String( init.body ) ) ).toMatchObject( {
			method: 'SendStreamingMessage',
			params: { message: { role: 'ROLE_USER', contextId: 'chat-1' } },
		} );
		expect( message ).toMatchObject( {
			stopReason: 'stop',
			content: [ { type: 'text', text: 'The site title is now **Corner Bakery**.' } ],
		} );
	} );
} );
