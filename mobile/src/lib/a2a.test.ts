import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendTurn } from './a2a';
import { basicAuth } from './auth';

const { fetch } = vi.hoisted( () => ( { fetch: vi.fn< typeof globalThis.fetch >() } ) );
vi.mock( 'expo/fetch', () => ( { fetch } ) );
vi.mock( 'expo-crypto', () => ( { randomUUID: () => crypto.randomUUID() } ) );

const endpoint = 'https://example.test/agent';
const credentials = { user_login: 'alice', password: 'example-password' };
const task = { kind: 'task', id: 'task-1', contextId: 'session-1', status: { state: 'working' } };
const artifact = ( text: string ) => ( {
	artifactId: 'answer',
	parts: [ { kind: 'text', text } ],
} );

function stream( ...events: object[] ) {
	const encoder = new TextEncoder();
	const bytes = encoder.encode(
		': heartbeat\r\n' +
			events
				.map( ( result ) => `data: ${ JSON.stringify( { jsonrpc: '2.0', result } ) }\r\n\r\n` )
				.join( '' )
	);
	return new Response(
		new ReadableStream( {
			start( controller ) {
				// Split both SSE lines and UTF-8 characters across native reads.
				for ( const byte of bytes ) controller.enqueue( Uint8Array.of( byte ) );
				controller.close();
			},
		} ),
		{ headers: { 'Content-Type': 'text/event-stream' } }
	);
}

beforeEach( () => fetch.mockReset() );

describe( 'sendTurn', () => {
	it( 'streams artifact chunks and stops at a final status without polling', async () => {
		const onContext = vi.fn();
		const onReply = vi.fn();
		fetch.mockResolvedValueOnce(
			stream(
				task,
				{ kind: 'artifact-update', taskId: task.id, artifact: artifact( 'Hi, ' ) },
				{
					kind: 'artifact-update',
					taskId: task.id,
					artifact: artifact( '🌍' ),
					append: true,
					lastChunk: true,
				},
				{ kind: 'status-update', taskId: task.id, status: { state: 'working' }, final: true }
			)
		);
		await sendTurn( {
			endpoint,
			getAuthorization: () => basicAuth( credentials ),
			text: 'Hello',
			onContext,
			onReply,
		} );
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		const [ url, request ] = fetch.mock.calls[ 0 ];
		expect( url ).toBe( endpoint );
		expect( request ).toMatchObject( {
			method: 'POST',
			redirect: 'error',
			headers: {
				Accept: 'text/event-stream',
				Authorization: `Basic ${ btoa( 'alice:example-password' ) }`,
			},
		} );
		const body = JSON.parse( String( request?.body ) );
		expect( body ).toMatchObject( {
			jsonrpc: '2.0',
			method: 'message/stream',
			params: {
				message: { kind: 'message', role: 'user', parts: [ { kind: 'text', text: 'Hello' } ] },
			},
		} );
		expect( body.params.message ).not.toHaveProperty( 'contextId' );
		expect( onContext ).toHaveBeenCalledWith( task.contextId );
		expect( onReply ).toHaveBeenCalledWith( 'Hi, ' );
		expect( onReply ).toHaveBeenLastCalledWith( 'Hi, 🌍' );
	} );

	it( 'reads the context from a status event when no task snapshot is streamed', async () => {
		const onContext = vi.fn();
		fetch.mockResolvedValueOnce(
			stream( {
				kind: 'status-update',
				taskId: task.id,
				contextId: task.contextId,
				status: { state: 'completed' },
				final: true,
			} )
		);
		await sendTurn( {
			endpoint,
			getAuthorization: () => 'Bearer example-token',
			text: 'Hello',
			onContext,
			onReply: vi.fn(),
		} );
		expect( onContext ).toHaveBeenCalledWith( task.contextId );
		expect( fetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'polls after early closure and takes the terminal artifact', async () => {
		vi.useFakeTimers();
		try {
			const onReply = vi.fn();
			fetch
				.mockResolvedValueOnce( stream( task ) )
				.mockResolvedValueOnce( Response.json( { result: task } ) )
				.mockResolvedValueOnce(
					Response.json( {
						result: {
							...task,
							status: { state: 'completed' },
							artifacts: [ artifact( 'Done' ) ],
						},
					} )
				);
			const done = sendTurn( {
				endpoint,
				getAuthorization: async () => 'Bearer example-token',
				text: 'Continue',
				contextId: task.contextId,
				onContext: vi.fn(),
				onReply,
			} );
			await vi.advanceTimersByTimeAsync( 249 );
			expect( fetch ).toHaveBeenCalledTimes( 1 );
			await vi.advanceTimersByTimeAsync( 1 );
			expect( fetch ).toHaveBeenCalledTimes( 2 );
			await vi.advanceTimersByTimeAsync( 499 );
			expect( fetch ).toHaveBeenCalledTimes( 2 );
			await vi.advanceTimersByTimeAsync( 1 );
			await done;
			expect( fetch ).toHaveBeenCalledTimes( 3 );
			expect(
				JSON.parse( String( fetch.mock.calls[ 0 ][ 1 ]?.body ) ).params.message.contextId
			).toBe( task.contextId );
			for ( const [ , request ] of fetch.mock.calls.slice( 1 ) ) {
				expect( request?.headers ).toMatchObject( {
					Accept: 'application/json',
					Authorization: 'Bearer example-token',
				} );
				expect( JSON.parse( String( request?.body ) ) ).toMatchObject( {
					method: 'tasks/get',
					params: { id: task.id },
				} );
			}
			expect( onReply ).toHaveBeenLastCalledWith( 'Done' );
		} finally {
			vi.useRealTimers();
		}
	} );
} );
