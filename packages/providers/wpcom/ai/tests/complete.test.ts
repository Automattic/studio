import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeWithWpcom } from '../complete';
import type { WpcomConfig } from '../../config';

const CONFIG = { token: 'token' } as WpcomConfig;
const REQUEST = { system: [], messages: [ { role: 'user' as const, content: 'Hello' } ] };

const ANSWER = [
	{ type: 'message_start', message: { usage: { input_tokens: 7 } } },
	{ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Opening ' } },
	{ type: 'content_block_delta', delta: { type: 'text_delta', text: 'painted — done' } },
	{ type: 'message_delta', usage: { output_tokens: 5 } },
	{ type: 'message_stop' },
];

/** The events as a stream cut into pieces that end mid-line and mid-character. */
function streamOf( events: unknown[] ) {
	const bytes = new TextEncoder().encode(
		events.map( ( event ) => `event: x\ndata: ${ JSON.stringify( event ) }\n\n` ).join( '' )
	);
	return new Response(
		new ReadableStream( {
			start( controller ) {
				for ( let at = 0; at < bytes.length; at += 7 ) {
					controller.enqueue( bytes.slice( at, at + 7 ) );
				}
				controller.close();
			},
		} )
	);
}

describe( 'completeWithWpcom', () => {
	afterEach( () => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	} );

	it( 'puts a streamed answer together', async () => {
		vi.stubGlobal( 'fetch', async () => streamOf( ANSWER ) );
		expect( await completeWithWpcom( CONFIG, REQUEST ) ).toEqual( {
			text: 'Opening painted — done',
			usage: { inputTokens: 7, outputTokens: 5 },
		} );
	} );

	it( 'asks again when an answer breaks off', async () => {
		vi.useFakeTimers( { shouldAdvanceTime: true, advanceTimeDelta: 1000 } );
		const send = vi
			.fn()
			.mockResolvedValueOnce( streamOf( ANSWER.slice( 0, 2 ) ) )
			.mockResolvedValueOnce( streamOf( ANSWER ) );
		vi.stubGlobal( 'fetch', send );
		expect( ( await completeWithWpcom( CONFIG, REQUEST ) ).text ).toBe( 'Opening painted — done' );
		expect( send ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'does not ask again when the request is refused', async () => {
		const send = vi.fn( async () => new Response( 'no credits', { status: 402 } ) );
		vi.stubGlobal( 'fetch', send );
		await expect( completeWithWpcom( CONFIG, REQUEST ) ).rejects.toThrow( 'HTTP 402' );
		expect( send ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'says when an answer was cut at its length', async () => {
		const send = vi.fn( async () =>
			streamOf( [
				...ANSWER.slice( 0, 3 ),
				{ type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
				{ type: 'message_stop' },
			] )
		);
		vi.stubGlobal( 'fetch', send );
		expect( await completeWithWpcom( CONFIG, REQUEST ) ).toMatchObject( { cutOff: true } );
		expect( send ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'asks once more when the proxy ran out of time, and not when the credits did', async () => {
		vi.useFakeTimers( { shouldAdvanceTime: true, advanceTimeDelta: 1000 } );
		const late = vi.fn( async () =>
			streamOf( [
				{
					type: 'error',
					error: { type: 'stream_truncated', message: 'cURL error 28: Operation timed out' },
				},
			] )
		);
		vi.stubGlobal( 'fetch', late );
		await expect( completeWithWpcom( CONFIG, REQUEST ) ).rejects.toThrow( 'cURL error 28' );
		expect( late ).toHaveBeenCalledTimes( 2 );

		const capped = vi.fn(
			async () => new Response( '{"code":"cost_cap_exceeded"}', { status: 429 } )
		);
		vi.stubGlobal( 'fetch', capped );
		await expect( completeWithWpcom( CONFIG, REQUEST ) ).rejects.toThrow( 'HTTP 429' );
		expect( capped ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'stops waiting to ask again when the request is stopped', async () => {
		const controller = new AbortController();
		const send = vi.fn( async () => {
			setTimeout( () => controller.abort( new Error( 'stopped' ) ) );
			return new Response( 'busy', { status: 503 } );
		} );
		vi.stubGlobal( 'fetch', send );
		await expect(
			completeWithWpcom( CONFIG, { ...REQUEST, signal: controller.signal } )
		).rejects.toThrow( 'stopped' );
		expect( send ).toHaveBeenCalledTimes( 1 );
	} );
} );
