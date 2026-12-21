// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import { normalizeContext } from '@earendil-works/pi-ai';
import { describe, expect, it, vi } from 'vitest';
import { createA2AConnection, getA2AConversation, readAgentCard } from '..';
import { sendA2AConversationMessage } from '../routed-chat';
import type { AssistantMessage, UserMessage } from '@earendil-works/pi-ai';
import type { IncomingMessage, ServerResponse } from 'node:http';

async function withServer(
	handle: ( request: IncomingMessage, response: ServerResponse ) => void | Promise< void >,
	test: ( origin: string ) => Promise< void >
) {
	const server = createServer( ( request, response ) => {
		Promise.resolve()
			.then( () => handle( request, response ) )
			.catch( ( error: unknown ) =>
				response.destroy( error instanceof Error ? error : undefined )
			);
	} );
	server.listen( 0, '127.0.0.1' );
	await once( server, 'listening' );
	const address = server.address();
	if ( ! address || typeof address === 'string' ) throw new Error( 'Expected a TCP address' );
	try {
		await test( `http://127.0.0.1:${ address.port }` );
	} finally {
		const closed = once( server, 'close' );
		server.close();
		server.closeAllConnections();
		await closed;
	}
}

const headers = { Authorization: 'Bearer test-token' };
const clientContextId = 'studio-chat-1';
const taskId = 'run-1';
const task = { kind: 'task', id: taskId, status: { state: 'working' } };
const textPart = ( text: string ) => ( { kind: 'text', text } );
const artifact = ( text: string ) => ( { artifactId: 'reply-1', parts: [ textPart( text ) ] } );
const chunk = ( text: string, append: boolean, lastChunk = false ) => ( {
	result: { kind: 'artifact-update', taskId, artifact: artifact( text ), append, lastChunk },
} );
const status = ( state: string, text?: string ) => ( {
	state,
	...( text && { message: { parts: [ textPart( text ) ] } } ),
} );
const final = ( state: string, text?: string ) => ( {
	result: { kind: 'status-update', taskId, status: status( state, text ), final: true },
} );

it( 'exposes each history reply’s agent slug', async () => {
	await withServer(
		( _request, response ) => {
			response.setHeader( 'Content-Type', 'application/json' );
			response.end(
				JSON.stringify( {
					result: {
						tasks: [
							{
								...task,
								contextId: clientContextId,
								history: [ 'editor', 'reviewer' ].map( ( agent, index ) => ( {
									kind: 'message',
									messageId: `reply-${ index }`,
									role: 'agent',
									parts: [ textPart( 'Done' ) ],
									metadata: { agent },
								} ) ),
							},
						],
						nextPageToken: '',
						pageSize: 1,
						totalSize: 1,
					},
				} )
			);
		},
		async ( endpoint ) => {
			const conversation = await getA2AConversation( { endpoint }, clientContextId );
			expect( conversation?.messages.map( ( { agent } ) => agent ) ).toEqual( [
				'editor',
				'reviewer',
			] );
		}
	);
} );

it.each( [ true, false ] )(
	'sends structured mentions and reads queued and silent results (queued: %s)',
	async ( queued ) => {
		await withServer(
			async ( request, response ) => {
				const body = [];
				for await ( const chunk of request ) body.push( chunk );
				expect( JSON.parse( Buffer.concat( body ).toString() ) ).toMatchObject( {
					method: 'message/send',
					params: {
						message: {
							contextId: clientContextId,
							parts: [ textPart( '@Editor' ) ],
							metadata: { mentions: [ { type: 'agent', id: 'editor' } ] },
						},
					},
				} );
				response.writeHead( queued ? 202 : 200, { 'Content-Type': 'application/json' } );
				response.end(
					JSON.stringify( {
						result: {
							contextId: clientContextId,
							status: { state: queued ? 'submitted' : 'completed' },
							metadata: { queued, responders: [], message_appended: true },
						},
					} )
				);
			},
			async ( endpoint ) => {
				expect(
					await sendA2AConversationMessage( { endpoint }, clientContextId, {
						id: taskId,
						text: '@Editor',
						mentions: [ { type: 'agent', id: 'editor' } ],
					} )
				).toMatchObject( { contextId: clientContextId, queued, responders: [] } );
			}
		);
	}
);
const previousReply: AssistantMessage = {
	role: 'assistant',
	content: [ { type: 'text', text: 'Previous reply' } ],
	api: 'a2a',
	provider: 'a2a',
	model: 'a2a',
	usage: {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
	stopReason: 'stop',
	timestamp: 2,
};

describe( 'createA2AConnection', () => {
	it( 'sends the prompt followed by turn context, when present', async () => {
		const prompt = {
			role: 'user',
			content: 'What did I ask last time?',
			timestamp: 3,
		} satisfies UserMessage;
		const turnContext = {
			role: 'user',
			content: '<studio-context>\n## Active site\nFranklin Works\n</studio-context>',
			timestamp: 4,
		} satisfies UserMessage;
		const receivedParts: unknown[] = [];
		await withServer(
			async ( request, response ) => {
				let raw = '';
				request.setEncoding( 'utf8' );
				for await ( const chunk of request ) raw += chunk;
				receivedParts.push( JSON.parse( raw ).params.message.parts );
				response.writeHead( 200, { 'Content-Type': 'text/event-stream' } );
				response.end( `data: ${ JSON.stringify( final( 'completed', 'Done' ) ) }\n\n` );
			},
			async ( endpoint ) => {
				const connection = createA2AConnection( { endpoint, contextId: 'studio-chat-1' } );
				for ( const messages of [ [ previousReply, prompt, turnContext ], [ prompt ] ] ) {
					const stream = connection.stream!( connection.model, normalizeContext( { messages } ) );
					expect( ( await stream.result() ).stopReason ).toBe( 'stop' );
				}
			}
		);
		expect( receivedParts ).toEqual( [
			[ textPart( prompt.content ), textPart( turnContext.content ) ],
			[ textPart( prompt.content ) ],
		] );
	} );

	it.each( [
		{
			name: 'streams artifact chunks',
			frames: [
				chunk( 'Draft', false ),
				chunk( 'Hello ', false ),
				chunk( '世界!', true, true ),
				final( 'completed', 'Hello 世界!' ),
			],
			text: 'Hello 世界!',
			deltas: [ 'Draft', 'Hello ', '世界!' ],
		},
		{
			name: 'reports a server-assigned context ID only once',
			taskContextId: 'server-ctx',
			frames: [ { result: { ...task, contextId: 'server-ctx' } }, final( 'completed', 'Done' ) ],
			text: 'Done',
			reportedContextId: 'server-ctx',
		},
		{
			name: 'does not report an echoed context ID',
			taskContextId: clientContextId,
			frames: [ final( 'completed', 'Done' ) ],
			text: 'Done',
		},
		{
			name: 'polls after an early close and reconciles the artifact',
			frames: [ chunk( 'Recovered ', false ) ],
			polls: [
				task,
				{
					...task,
					contextId: 'polled-ctx',
					status: status( 'completed' ),
					artifacts: [ artifact( 'Recovered reply' ) ],
				},
			],
			text: 'Recovered reply',
			reportedContextId: 'polled-ctx',
		},
		{
			name: 'ends the turn for input-required',
			frames: [ final( 'input-required', 'Which site?' ) ],
			text: 'Which site?',
		},
		{
			name: 'surfaces a failed status',
			frames: [ final( 'failed', 'Task failed' ) ],
			error: 'Task failed',
		},
		{
			name: 'surfaces JSON-RPC errors',
			frames: [ { error: { code: -32603, message: 'Agent unavailable' } } ],
			error: 'Agent unavailable',
		},
	] )( '$name', async ( testCase ) => {
		const { frames, polls = [], text, error, deltas, taskContextId, reportedContextId } = testCase;
		const onContextId = vi.fn();
		const requests: { accept?: string; authorization?: string; body: unknown }[] = [];
		await withServer(
			async ( request, response ) => {
				let raw = '';
				request.setEncoding( 'utf8' );
				for await ( const chunk of request ) raw += chunk;
				const body = JSON.parse( raw );
				requests.push( {
					accept: request.headers.accept,
					authorization: request.headers.authorization,
					body,
				} );
				if ( body.method === 'message/stream' ) {
					response.writeHead( 200, { 'Content-Type': 'text/event-stream' } );
					response.write( ': heartbeat\r\n\r\nda' );
					response.end(
						[ { result: { ...task, contextId: taskContextId } }, ...frames ]
							.map(
								( frame ) =>
									`data: ${ JSON.stringify( { jsonrpc: '2.0', id: body.id, ...frame } ) }\r\n\r\n`
							)
							.join( '' )
							.slice( 2 )
					);
				} else {
					response.writeHead( 200, { 'Content-Type': 'application/json' } );
					response.end(
						JSON.stringify( {
							jsonrpc: '2.0',
							id: body.id,
							result: polls[ requests.length - 2 ],
						} )
					);
				}
			},
			async ( endpoint ) => {
				const connection = createA2AConnection( {
					endpoint,
					headers,
					contextId: clientContextId,
					model: 'chosen-model',
					onContextId,
				} );
				const stream = connection.stream!(
					connection.model,
					normalizeContext( {
						messages: [
							{ role: 'user', content: 'Earlier message', timestamp: 1 },
							previousReply,
							{
								role: 'user',
								content: [
									{ type: 'text', text: 'Look at this' },
									{ type: 'image', mimeType: 'image/png', data: 'AQID' },
								],
								timestamp: 3,
							},
						],
					} )
				);
				const received: string[] = [];
				for await ( const event of stream ) {
					if ( event.type === 'text_delta' ) received.push( event.delta );
				}
				if ( deltas ) expect( received ).toEqual( deltas );
				const output = await stream.result();
				expect( output.stopReason ).toBe( error ? 'error' : 'stop' );
				expect( output.errorMessage ).toBe( error );
				if ( text ) expect( output.content ).toEqual( [ { type: 'text', text } ] );
			}
		);
		expect( onContextId.mock.calls ).toEqual( reportedContextId ? [ [ reportedContextId ] ] : [] );
		expect( requests ).toEqual( [
			{
				accept: 'text/event-stream',
				authorization: headers.Authorization,
				body: {
					jsonrpc: '2.0',
					id: expect.any( String ),
					method: 'message/stream',
					params: {
						message: {
							kind: 'message',
							role: 'user',
							messageId: expect.stringMatching( /^[\da-f-]{36}$/ ),
							contextId: clientContextId,
							parts: [
								textPart( 'Look at this' ),
								{ kind: 'file', file: { mimeType: 'image/png', bytes: 'AQID' } },
							],
						},
						metadata: { model: 'chosen-model' },
					},
				},
			},
			...polls.map( () => ( {
				accept: 'application/json',
				authorization: headers.Authorization,
				body: {
					jsonrpc: '2.0',
					id: expect.any( String ),
					method: 'tasks/get',
					params: { id: taskId },
				},
			} ) ),
		] );
	} );
} );

it( 'aborts an in-flight tasks/get request', async () => {
	const controller = new AbortController();
	let polled = false;
	await withServer(
		( request, response ) => {
			if ( request.headers.accept === 'text/event-stream' ) {
				response.writeHead( 200, { 'Content-Type': 'text/event-stream' } );
				response.end( `data: ${ JSON.stringify( { result: task } ) }\n\n` );
			} else {
				polled = true;
				controller.abort();
			}
		},
		async ( endpoint ) => {
			const connection = createA2AConnection( { endpoint, contextId: 'studio-chat-1' } );
			const stream = connection.stream!( connection.model, normalizeContext( { messages: [] } ), {
				signal: controller.signal,
			} );
			expect( ( await stream.result() ).stopReason ).toBe( 'aborted' );
		}
	);
	expect( polled ).toBe( true );
} );

it( 'reads discovery and explicit Agent Card URLs with the supplied headers', async () => {
	const requests: ( string | undefined )[][] = [];
	const card = {
		url: 'https://example.test/?rest_route=/agents/help',
		name: 'Help',
		capabilities: { streaming: true },
		defaultInputModes: [ 'text/plain', 'image/png' ],
	};
	await withServer(
		( request, response ) => {
			requests.push( [ request.method, request.url, request.headers.authorization ] );
			response.writeHead( 200, { 'Content-Type': 'application/json' } );
			response.end( JSON.stringify( { protocolVersion: '0.3.0', ...card } ) );
		},
		async ( origin ) => {
			expect( await readAgentCard( `${ origin }/wordpress/`, { headers } ) ).toEqual( card );
			expect(
				await readAgentCard( `${ origin }/agents/help/agent-card.json`, { headers } )
			).toEqual( card );
		}
	);
	expect( requests ).toEqual( [
		[ 'GET', '/wordpress/.well-known/agent-card.json', headers.Authorization ],
		[ 'GET', '/agents/help/agent-card.json', headers.Authorization ],
	] );
} );
