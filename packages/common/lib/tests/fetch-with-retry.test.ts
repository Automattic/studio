/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithRetry } from '../fetch-with-retry';

beforeEach( () => {
	vi.useFakeTimers( { toFake: [ 'setTimeout', 'clearTimeout', 'performance' ] } );
	vi.spyOn( console, 'warn' ).mockImplementation( () => {} );
} );

afterEach( () => {
	vi.useRealTimers();
	vi.restoreAllMocks();
} );

describe( 'fetchWithRetry', () => {
	it.each( [ new TypeError( 'fetch failed' ), { code: 'UND_ERR_SOCKET' } ] )(
		'retries a connection error: %s',
		async ( error ) => {
			const request = vi
				.fn()
				.mockRejectedValueOnce( error )
				.mockResolvedValueOnce( new Response() );
			const pending = fetchWithRetry( 'GET', request );

			await vi.advanceTimersByTimeAsync( 200 );
			expect( ( await pending ).status ).toBe( 200 );
			expect( request ).toHaveBeenCalledTimes( 2 );
		}
	);

	it( 'does not retry if Retry-After exceeds the budget', async () => {
		const response = new Response( null, { status: 503, headers: { 'Retry-After': '60' } } );
		const request = vi.fn().mockResolvedValue( response );

		expect( await fetchWithRetry( 'HEAD', request ) ).toBe( response );
		expect( request ).toHaveBeenCalledTimes( 1 );
	} );
	it.each( [ 429, 503 ] )( 'honors Retry-After on a %s', async ( status ) => {
		const request = vi
			.fn()
			.mockResolvedValueOnce( new Response( null, { status, headers: { 'Retry-After': '1' } } ) )
			.mockResolvedValueOnce( new Response() );
		const pending = fetchWithRetry( 'HEAD', request );

		await vi.advanceTimersByTimeAsync( 999 );
		expect( request ).toHaveBeenCalledTimes( 1 );
		await vi.advanceTimersByTimeAsync( 1 );
		expect( ( await pending ).status ).toBe( 200 );
		expect( request ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'stops immediately if the caller aborts during backoff', async () => {
		const request = vi.fn().mockResolvedValue( new Response( null, { status: 502 } ) );
		const caller = new AbortController();
		const pending = fetchWithRetry( 'HEAD', request, caller.signal );
		const rejected = expect( pending ).rejects.toBe( reason );

		await vi.advanceTimersByTimeAsync( 0 );
		expect( console.warn ).toHaveBeenCalledTimes( 1 );
		caller.abort( reason );
		await rejected;
		expect( vi.getTimerCount() ).toBe( 0 );
		expect( request ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'retries the internal response timeout but caps the extra time', async () => {
		const request = vi.fn(
			( signal: AbortSignal ) =>
				new Promise< Response >( ( _resolve, reject ) => {
					signal.addEventListener( 'abort', () => reject( signal.reason ), { once: true } );
				} )
		);
		const rejected = expect( fetchWithRetry( 'HEAD', request ) ).rejects.toHaveProperty(
			'name',
			'TimeoutError'
		);

		await vi.advanceTimersByTimeAsync( 8_000 );
		await rejected;
		expect( request ).toHaveBeenCalledTimes( 2 );
	} );
} );

const reason = new DOMException( 'Caller deadline', 'TimeoutError' );
