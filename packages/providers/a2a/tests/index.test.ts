// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import { normalizeContext } from '@earendil-works/pi-ai';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createA2AConnection, readAgentCard, type A2AConversation } from '..';
import { createSiteAgentConnection as createCardConnection } from '../../site-agent';
import { createSiteAgentConnection } from '../../wpcom/sites/agent';
import type { AssistantMessage, UserMessage } from '@earendil-works/pi-ai';
import type { IncomingMessage, ServerResponse } from 'node:http';

const clientContext =
	'https://github.com/Automattic/agents-api/blob/main/docs/external-clients.md#a2a-client-context-v1';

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

async function readBody( request: IncomingMessage ) {
	let raw = '';
	request.setEncoding( 'utf8' );
	for await ( const chunk of request ) raw += chunk;
	return JSON.parse( raw );
}

const headers = { Authorization: 'Bearer test-token' };
const ids = { taskId: 'run-1', contextId: 'studio-chat-1' };
const message = ( text: string, messageId = 'msg-1' ) => ( {
	messageId,
	role: 'ROLE_AGENT',
	parts: [ { text }, { data: { ignored: true } } ],
} );
const status = ( state: string, text?: string ) => ( {
	state: `TASK_STATE_${ state }`,
	...( text && { message: message( text ) } ),
} );
const artifact = ( text: string ) => ( { artifactId: 'run-1-reply', parts: [ { text } ] } );
const task = ( state: string, reply?: string, text?: string ) => ( {
	id: ids.taskId,
	contextId: ids.contextId,
	status: status( state, text ),
	...( reply && { artifacts: [ artifact( reply ) ] } ),
} );
const chunk = ( text: string, append: boolean, lastChunk = false ) => ( {
	result: { artifactUpdate: { ...ids, artifact: artifact( text ), append, lastChunk } },
} );
const update = ( state: string, text?: string ) => ( {
	result: { statusUpdate: { ...ids, status: status( state, text ) } },
} );
const working = { result: { task: task( 'WORKING' ) } };
const notFound = { error: { code: -32001, message: 'Task not found' } };

interface Answer {
	frames: object[];
	// Break the connection after the frames, or end the stream inside another event.
	drop?: 'connection' | 'event';
	// Answer with one JSON document, as GetTask and errors do.
	json?: boolean;
	httpStatus?: number;
}

function answer(
	response: ServerResponse,
	id: unknown,
	{ frames, drop, json, httpStatus = 200 }: Answer
) {
	const payloads = frames.map( ( frame ) => JSON.stringify( { jsonrpc: '2.0', id, ...frame } ) );
	if ( json ) {
		response.writeHead( httpStatus, { 'Content-Type': 'application/json' } );
		response.end( payloads[ 0 ] );
		return;
	}
	response.writeHead( 200, { 'Content-Type': 'text/event-stream' } );
	response.write( ': heartbeat\r\n\r\nda' );
	const events = payloads.map( ( payload ) => `data: ${ payload }\r\n\r\n` ).join( '' );
	const body = `${ events }${ drop === 'event' ? 'data: {"result":' : '' }`.slice( 2 );
	if ( drop === 'connection' ) {
		response.write( body, () => response.destroy() );
	} else {
		response.end( body );
	}
}

const turn = ( ...frames: object[] ): Answer => ( { frames: [ working, ...frames ] } );
const poll = ( result: object ): Answer => ( { frames: [ { result } ], json: true } );
const refused: Answer = {
	frames: [ { error: { code: -32004, message: 'Unsupported operation' } } ],
	json: true,
};
const rateLimited: Answer = {
	frames: [ { error: { code: -32000, message: 'Peer is rate limited' } } ],
	json: true,
};
const unavailable: Answer = { frames: [], json: true, httpStatus: 503 };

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

it( 'continues the same context on the newly selected agent endpoint', async () => {
	const contextId = 'studio-chat-1';
	const fetchSpy = vi
		.spyOn( globalThis, 'fetch' )
		.mockImplementation(
			async () => new Response( `data: ${ JSON.stringify( update( 'COMPLETED', 'Done' ) ) }\n\n` )
		);
	try {
		for ( const agentId of [ 'site-agent', 'reviewer' ] ) {
			const connection = createSiteAgentConnection(
				{ blogId: 42, token: 'test-token' },
				{ agentId, sessionId: contextId }
			);
			const stream = connection.stream!(
				connection.model,
				normalizeContext( {
					messages: [ { role: 'user', content: 'Hello', timestamp: 0 } ],
				} )
			);
			expect( await stream.result() ).toMatchObject( { agent: agentId, stopReason: 'stop' } );
		}
		expect(
			fetchSpy.mock.calls.map( ( [ url, request ] ) => {
				const { method, params } = JSON.parse( String( request?.body ) );
				return { url, method, contextId: params.message.contextId };
			} )
		).toEqual(
			[ 'site-agent', 'reviewer' ].map( ( agentId ) => ( {
				url: `https://public-api.wordpress.com/wpcom/v2/sites/42/ai/agent/${ agentId }`,
				method: 'SendStreamingMessage',
				contextId,
			} ) )
		);
	} finally {
		fetchSpy.mockRestore();
	}
} );

describe( 'createA2AConnection', () => {
	it( 'sends the prompt followed by turn context, when present, and no client unless given', async () => {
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
				const { id, params } = await readBody( request );
				const { parts, extensions } = params.message;
				receivedParts.push( parts );
				expect( [ extensions, request.headers[ 'a2a-extensions' ] ] ).toEqual( [
					undefined,
					undefined,
				] );
				answer( response, id, { frames: [ update( 'COMPLETED', 'Done' ) ] } );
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
			[ { text: prompt.content }, { text: turnContext.content } ],
			[ { text: prompt.content } ],
		] );
	} );

	it.each< {
		name: string;
		answers: Answer[];
		streaming?: boolean;
		methods?: string[];
		text?: string;
		error?: string;
		deltas?: string[];
		blocks?: string[];
		delays?: number[];
	} >( [
		{
			name: 'streams artifact chunks',
			answers: [
				turn(
					chunk( 'Draft', false ),
					chunk( 'Hello ', false ),
					chunk( '世界!', true, true ),
					update( 'COMPLETED', 'Hello 世界!' )
				),
			],
			text: 'Hello 世界!',
			deltas: [ 'Draft', 'Hello ', '世界!' ],
		},
		{
			name: 'replaces a status message the agent edits, and shows its artifact once',
			answers: [
				turn(
					update( 'WORKING', '> hello there' ),
					update( 'WORKING', 'hello there' ),
					chunk( 'hello there', false, true ),
					update( 'COMPLETED', 'hello there' )
				),
			],
			text: 'hello there',
		},
		{
			name: 'continues a status message whose last edit arrives only in the artifact',
			answers: [
				turn(
					update( 'WORKING', 'Hello' ),
					chunk( 'Hello world', false, true ),
					update( 'COMPLETED' )
				),
			],
			text: 'Hello world',
			deltas: [ 'Hello', ' world' ],
		},
		{
			name: 'shows a completed status message',
			answers: [ turn( update( 'COMPLETED', 'Done' ) ) ],
			text: 'Done',
		},
		{
			name: 'shows the artifact of a task that is complete in its first event',
			answers: [ { frames: [ { result: { task: task( 'COMPLETED', 'Done' ) } } ] } ],
			text: 'Done',
		},
		{
			name: 'shows a message sent in place of a task',
			answers: [ { frames: [ { result: { message: message( 'Just a message' ) } } ] } ],
			text: 'Just a message',
		},
		{
			name: 'subscribes again after the stream ends early, without repeating text',
			answers: [
				turn( chunk( 'Hello ', false ) ),
				{
					frames: [
						{ result: { task: task( 'WORKING', 'Hello wor' ) } },
						chunk( 'ld', true ),
						update( 'COMPLETED' ),
					],
				},
			],
			methods: [ 'SubscribeToTask' ],
			text: 'Hello world',
			deltas: [ 'Hello ', 'wor', 'ld' ],
		},
		{
			name: 'subscribes again each time the connection breaks',
			answers: [
				{ ...turn( chunk( 'One', false ) ), drop: 'connection' },
				{
					frames: [ { result: { task: task( 'WORKING', 'One' ) } }, chunk( ' two', true ) ],
					drop: 'event',
				},
				{ frames: [ { result: { task: task( 'COMPLETED', 'One two three' ) } } ] },
			],
			methods: [ 'SubscribeToTask', 'SubscribeToTask' ],
			text: 'One two three',
			deltas: [ 'One', ' two', ' three' ],
		},
		{
			name: 'polls when subscribing fails',
			answers: [
				{ ...turn( chunk( 'Recovered ', false ) ), drop: 'connection' },
				refused,
				poll( task( 'WORKING' ) ),
				poll( task( 'COMPLETED', 'Recovered reply' ) ),
			],
			methods: [ 'SubscribeToTask', 'GetTask', 'GetTask' ],
			text: 'Recovered reply',
		},
		{
			name: 'polls task history in order and backs off only while it is unchanged',
			answers: [
				{ frames: [ { result: { task: task( 'SUBMITTED' ) } } ] },
				refused,
				poll( task( 'SUBMITTED' ) ),
				...Array< Answer >( 5 ).fill( poll( task( 'WORKING' ) ) ),
				poll( {
					...task( 'WORKING' ),
					history: [
						{ ...message( 'Prompt', 'user' ), role: 'ROLE_USER' },
						{ ...message( 'Older turn', 'old' ), taskId: 'old-task' },
						message( 'First' ),
						message( 'Second', 'msg-2' ),
					],
					status: { ...status( 'WORKING' ), message: message( 'Second', 'msg-2' ) },
				} ),
				poll( {
					...task( 'WORKING' ),
					history: [ message( 'First' ), message( 'Second', 'msg-2' ) ],
				} ),
				poll( {
					...task( 'WORKING' ),
					history: [ message( 'Edited' ), message( 'Second', 'msg-2' ) ],
				} ),
				poll( {
					...task( 'COMPLETED', 'Done' ),
					history: [
						message( 'Edited' ),
						message( 'Second', 'msg-2' ),
						message( 'Done', 'msg-3' ),
					],
					status: { ...status( 'COMPLETED' ), message: message( 'Done', 'msg-3' ) },
				} ),
			],
			methods: [ 'SubscribeToTask', ...Array< string >( 10 ).fill( 'GetTask' ) ],
			blocks: [ 'Edited', 'Second', 'Done' ],
			deltas: [ 'First', 'Second', 'Edited', 'Done' ],
			delays: [ 250, 500, 250, 500, 1_000, 2_000, 2_000, 250, 500, 250 ],
		},
		{
			name: 'says the connection was lost when the server has no record of the task',
			answers: [
				{ ...turn( chunk( 'Partial', false ) ), drop: 'connection' },
				{ frames: [ notFound ] },
				{ frames: [ notFound ], json: true },
			],
			methods: [ 'SubscribeToTask', 'GetTask' ],
			text: 'Partial',
			error: 'The connection to the agent was lost before it finished replying.',
		},
		{
			name: 'surfaces a failure that ends a resumed task',
			answers: [ turn(), { frames: [ working, update( 'FAILED', 'Task failed' ) ] } ],
			methods: [ 'SubscribeToTask' ],
			error: 'Task failed',
		},
		...[ 'INPUT_REQUIRED', 'AUTH_REQUIRED' ].map( ( state ) => ( {
			name: `ends the turn for ${ state }`,
			answers: [ turn( update( state, 'Which site?' ) ) ],
			text: 'Which site?',
		} ) ),
		...[ 'FAILED', 'CANCELED', 'REJECTED' ].map( ( state ) => ( {
			name: `surfaces the ${ state } state`,
			answers: [ turn( update( state ) ) ],
			error: `A2A task: TASK_STATE_${ state }`,
		} ) ),
		{
			name: 'surfaces JSON-RPC errors in the stream',
			answers: [ turn( { error: { code: -32603, message: 'Agent unavailable' } } ) ],
			error: 'Agent unavailable',
		},
		{
			name: 'surfaces JSON-RPC errors sent in place of a stream',
			answers: [ refused ],
			error: 'Unsupported operation',
		},
		{
			name: 'shows a message from an agent that doesn’t stream',
			streaming: false,
			answers: [ poll( { message: message( 'Just a message' ) } ) ],
			text: 'Just a message',
		},
		{
			name: 'shows a finished task from an agent that doesn’t stream',
			streaming: false,
			answers: [ poll( { task: task( 'COMPLETED', 'Done' ) } ) ],
			text: 'Done',
		},
		{
			name: 'polls a working task of an agent that doesn’t stream, without repeating text',
			streaming: false,
			answers: [
				poll( { task: task( 'WORKING', '', 'Looking…' ) } ),
				poll( task( 'WORKING', 'Hello ', 'Looking…' ) ),
				poll( {
					...task( 'COMPLETED', 'Hello world' ),
					status: { ...status( 'COMPLETED' ), message: message( 'Hello world', 'msg-2' ) },
				} ),
			],
			methods: [ 'GetTask', 'GetTask' ],
			deltas: [ 'Looking…', 'Hello ', 'world' ],
		},
		{
			name: 'keeps polling after failed checks, and shows the reply once',
			streaming: false,
			answers: [
				poll( { task: task( 'WORKING', 'Hello ' ) } ),
				rateLimited,
				unavailable,
				{ frames: [], drop: 'connection' },
				poll( task( 'COMPLETED', 'Hello world' ) ),
			],
			methods: Array( 4 ).fill( 'GetTask' ),
			text: 'Hello world',
			deltas: [ 'Hello ', 'world' ],
		},
		{
			name: 'ends with the last error after 10 failed checks in a row',
			streaming: false,
			answers: [
				poll( working.result ),
				...Array< Answer >( 9 ).fill( rateLimited ),
				poll( task( 'WORKING' ) ),
				...Array< Answer >( 9 ).fill( unavailable ),
				rateLimited,
			],
			methods: Array( 20 ).fill( 'GetTask' ),
			error: 'Peer is rate limited',
		},
		{
			name: 'stops polling when the credentials are rejected',
			streaming: false,
			answers: [ poll( working.result ), { ...unavailable, httpStatus: 401 } ],
			methods: [ 'GetTask' ],
			error: 'A2A GetTask: HTTP 401',
		},
		{
			name: 'stops polling when the credentials are rejected with a JSON-RPC error',
			streaming: false,
			answers: [
				poll( working.result ),
				{
					frames: [ { error: { code: -32000, message: 'Forbidden' } } ],
					json: true,
					httpStatus: 403,
				},
			],
			methods: [ 'GetTask' ],
			error: 'Forbidden',
		},
	] )( '$name', async ( scenario ) => {
		const { answers, streaming, methods = [], text, error, deltas, blocks, delays } = scenario;
		// Only the client's own delays: fetch sets timers here too.
		const backoffs = [ 250, 500, 1_000, 2_000, 4_000 ];
		const { setTimeout } = globalThis;
		const timers = vi
			.spyOn( globalThis, 'setTimeout' )
			.mockImplementation( ( callback, ms = 0, ...args ) =>
				setTimeout( callback, backoffs.includes( ms ) ? 0 : ms, ...args )
			);
		onTestFinished( () => timers.mockRestore() );
		const requests: object[] = [];
		await withServer(
			async ( request, response ) => {
				const body = await readBody( request );
				requests.push( {
					version: request.headers[ 'a2a-version' ],
					accept: request.headers.accept,
					authorization: request.headers.authorization,
					extensions: request.headers[ 'a2a-extensions' ],
					body,
				} );
				answer( response, body.id, answers[ requests.length - 1 ] );
			},
			async ( endpoint ) => {
				const connection = createA2AConnection( {
					endpoint,
					headers,
					streaming,
					contextId: 'studio-chat-1',
					model: 'chosen-model',
					client: { name: 'acme-desk', label: 'Acme Desk' },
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
				if ( text || blocks ) {
					expect( output.content ).toEqual(
						( blocks ?? [ text ] ).map( ( text ) => ( { type: 'text', text } ) )
					);
				}
			}
		);
		if ( delays ) {
			expect(
				timers.mock.calls.map( ( [ , ms ] ) => ms ).filter( ( ms ) => backoffs.includes( ms ?? 0 ) )
			).toEqual( delays );
		}
		const request = ( method: string, params: object ) => ( {
			version: '1.0',
			accept: [ 'SendMessage', 'GetTask' ].includes( method )
				? 'application/json'
				: 'text/event-stream',
			authorization: headers.Authorization,
			extensions: clientContext,
			body: { jsonrpc: '2.0', id: expect.any( String ), method, params },
		} );
		expect( requests ).toEqual( [
			request( streaming === false ? 'SendMessage' : 'SendStreamingMessage', {
				message: {
					role: 'ROLE_USER',
					messageId: expect.stringMatching( /^[\da-f-]{36}$/ ),
					contextId: 'studio-chat-1',
					parts: [ { text: 'Look at this' }, { raw: 'AQID', mediaType: 'image/png' } ],
					extensions: [ clientContext ],
					metadata: {
						[ clientContext ]: { client: { name: 'acme-desk', label: 'Acme Desk' } },
					},
				},
				...( streaming === false && { configuration: { returnImmediately: true } } ),
				metadata: { model: 'chosen-model' },
			} ),
			...methods.map( ( method ) => request( method, { id: ids.taskId } ) ),
		] );
	} );

	it.each( [ true, false ] )(
		'continues the conversation the server started, answering its paused task (streaming: %s)',
		async ( streaming ) => {
			const sent: object[] = [];
			const conversations: A2AConversation[] = [];
			const replies: unknown[] = [];
			await withServer(
				async ( request, response ) => {
					const { id, method, params } = await readBody( request );
					if ( method === 'GetTask' ) {
						answer( response, id, poll( task( 'COMPLETED', '', 'Done' ) ) );
						return;
					}
					const { contextId, taskId } = params.message;
					sent.push( { contextId, taskId } );
					if ( ! streaming ) {
						answer( response, id, poll( { task: task( 'INPUT_REQUIRED', '', 'Which?' ) } ) );
						return;
					}
					// An answered task's stream can start with the task as it was: still paused, still asking.
					const frames = taskId
						? [
								{ result: { task: task( 'INPUT_REQUIRED', '', 'Which?' ) } },
								update( 'COMPLETED', 'Done' ),
						  ]
						: [ update( 'INPUT_REQUIRED', 'Which?' ) ];
					answer( response, id, { frames } );
				},
				async ( endpoint ) => {
					for ( let index = 0; index < 3; index++ ) {
						const connection = createA2AConnection( {
							endpoint,
							streaming,
							...conversations.at( -1 ),
							onConversation: ( conversation ) => conversations.push( conversation ),
						} );
						const { content } = await connection.stream!(
							connection.model,
							normalizeContext( { messages: [] } )
						).result();
						replies.push( content.map( ( part ) => part.type === 'text' && part.text ) );
					}
				}
			);
			const { contextId, taskId } = ids;
			expect( replies ).toEqual( [ [ 'Which?' ], [ 'Done' ], [ 'Which?' ] ] );
			expect( sent ).toEqual( [ {}, { contextId, taskId }, { contextId } ] );
			expect( conversations ).toEqual( [
				{ contextId, taskId },
				{ contextId },
				{ contextId, taskId },
			] );
		}
	);
} );

it( 'doesn’t stream from an agent whose card declares no streaming', async () => {
	const methods: string[] = [];
	await withServer(
		async ( request, response ) => {
			if ( request.method === 'GET' ) {
				response.end(
					JSON.stringify( {
						name: 'Help',
						capabilities: {},
						defaultInputModes: [ 'text/plain' ],
						supportedInterfaces: [
							{
								url: `http://${ request.headers.host }/agent`,
								protocolBinding: 'JSONRPC',
								protocolVersion: '1.0',
							},
						],
					} )
				);
				return;
			}
			const { id, method } = await readBody( request );
			methods.push( method );
			answer( response, id, poll( { message: message( 'Done' ) } ) );
		},
		async ( origin ) => {
			const connection = createCardConnection(
				{ agentId: 'help', sessionId: 'studio-chat-1' },
				async () => ( { read: async () => undefined, write: async () => undefined } ),
				async () => ( {
					card: `${ origin }/agent-card.json`,
					keyPrefix: 'test',
					siteId: 'site',
					wpUser: '',
					unknownUserMessage: '',
					runPhp: async () => ( { user_login: 'admin', password: 'password' } ),
				} )
			);
			const stream = connection.stream!( connection.model, normalizeContext( { messages: [] } ) );
			expect( ( await stream.result() ).stopReason ).toBe( 'stop' );
		}
	);
	expect( methods ).toEqual( [ 'SendMessage' ] );
} );

it.each( [
	{ method: 'SubscribeToTask', streaming: true },
	{ method: 'GetTask', streaming: true },
	{ method: 'GetTask', streaming: false },
] )(
	'cancels the task when aborted during $method (streaming: $streaming), even if the agent refuses',
	async ( { method, streaming } ) => {
		const controller = new AbortController();
		const methods: string[] = [];
		await withServer(
			async ( request, response ) => {
				const body = await readBody( request );
				methods.push( body.method );
				if ( body.method === method ) controller.abort();
				else if ( body.method === 'SendStreamingMessage' ) answer( response, body.id, turn() );
				else if ( body.method === 'SendMessage' )
					answer( response, body.id, poll( working.result ) );
				else answer( response, body.id, refused );
			},
			async ( endpoint ) => {
				const connection = createA2AConnection( {
					endpoint,
					streaming,
					contextId: 'studio-chat-1',
				} );
				const stream = connection.stream!( connection.model, normalizeContext( { messages: [] } ), {
					signal: controller.signal,
				} );
				expect( ( await stream.result() ).stopReason ).toBe( 'aborted' );
				await vi.waitFor( () => expect( methods.slice( -2 ) ).toEqual( [ method, 'CancelTask' ] ) );
			}
		);
	}
);

it( 'reads discovery and explicit Agent Card URLs with the supplied headers', async () => {
	const requests: ( string | undefined )[][] = [];
	const card = {
		name: 'Help',
		capabilities: { streaming: true },
		defaultInputModes: [ 'text/plain', 'image/png' ],
	};
	const url = 'https://example.test/?rest_route=/agents/help';
	const supportedInterfaces = [
		{ url: 'grpc.example.test:443', protocolBinding: 'GRPC', protocolVersion: '1.0' },
		{ url: 'https://example.test/old', protocolBinding: 'JSONRPC', protocolVersion: '0.3' },
		{ url, protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
		{ url: 'https://example.test/second', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
	];
	await withServer(
		( request, response ) => {
			requests.push( [ request.method, request.url, request.headers.authorization ] );
			response.writeHead( 200, { 'Content-Type': 'application/json' } );
			response.end( JSON.stringify( { ...card, supportedInterfaces } ) );
		},
		async ( origin ) => {
			expect( await readAgentCard( `${ origin }/wordpress/`, { headers } ) ).toEqual( {
				...card,
				url,
			} );
			expect(
				await readAgentCard( `${ origin }/agents/help/agent-card.json`, { headers } )
			).toEqual( { ...card, url } );
		}
	);
	expect( requests ).toEqual( [
		[ 'GET', '/wordpress/.well-known/agent-card.json', headers.Authorization ],
		[ 'GET', '/agents/help/agent-card.json', headers.Authorization ],
	] );
} );

it.each( [
	{
		name: 'only other interfaces',
		interfaces: [
			[ 'JSONRPC', '0.3' ],
			[ 'GRPC', '1.0' ],
		],
	},
	{ name: 'no interfaces', interfaces: undefined },
] )( 'refuses an Agent Card with $name', async ( { interfaces } ) => {
	await withServer(
		( _request, response ) => {
			response.end(
				JSON.stringify( {
					name: 'Help',
					capabilities: {},
					defaultInputModes: [ 'text/plain' ],
					supportedInterfaces: interfaces?.map( ( [ protocolBinding, protocolVersion ] ) => ( {
						url: 'https://example.test/agent',
						protocolBinding,
						protocolVersion,
					} ) ),
				} )
			);
		},
		async ( origin ) => {
			await expect( readAgentCard( origin ) ).rejects.toThrow(
				'This agent doesn’t support A2A 1.0 over JSON-RPC.'
			);
		}
	);
} );

it( 'sends mentions and credits each reply to the agent that wrote it', async () => {
	let metadata: unknown;
	const responders = [
		{ agent_slug: 'ledger', status: 'completed', reply: 'Blue Heron.' },
		{ agent_slug: 'quiet', status: 'completed', reply: '' },
		{ agent_slug: 'editor', status: 'completed', reply: 'Reminder drafted.' },
	];
	const completed = update( 'COMPLETED' ).result.statusUpdate;
	await withServer(
		async ( request, response ) => {
			const { id, params } = await readBody( request );
			metadata ??= params.message.metadata;
			answer(
				response,
				id,
				turn( chunk( 'Blue Heron.', false, true ), {
					result: { statusUpdate: { ...completed, metadata: { responders } } },
				} )
			);
		},
		async ( endpoint ) => {
			const connection = createA2AConnection( {
				endpoint,
				agentId: 'ledger',
				mentions: [
					{ type: 'user', id: '5' },
					{ type: 'agent', id: 'ledger' },
					{ type: 'agent', id: 'editor' },
				],
			} );
			const stream = connection.stream!( connection.model, normalizeContext( { messages: [] } ) );
			expect( ( await stream.result() ).content ).toEqual( [
				{ type: 'text', text: 'Blue Heron.', agent: 'ledger' },
				{ type: 'text', text: 'Reminder drafted.', agent: 'editor' },
			] );

			// A chat that can't mention agents shows only the task's own reply.
			const single = createA2AConnection( { endpoint, agentId: 'ledger' } );
			const reply = single.stream!( single.model, normalizeContext( { messages: [] } ) );
			expect( ( await reply.result() ).content ).toEqual( [
				{ type: 'text', text: 'Blue Heron.' },
			] );
		}
	);
	expect( metadata ).toEqual( {
		mentions: [
			{ type: 'user', id: '5' },
			{ type: 'agent', id: 'ledger' },
			{ type: 'agent', id: 'editor' },
		],
	} );
} );
