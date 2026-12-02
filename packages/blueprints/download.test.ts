import { lookup } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlueprint } from './download';
import type { LookupAddress } from 'node:dns';
import type { IncomingMessage } from 'node:http';

vi.mock( 'node:dns/promises', () => ( { lookup: vi.fn() } ) );

afterEach( () => {
	vi.restoreAllMocks();
	vi.useRealTimers();
} );
const mockLookup = vi.mocked( lookup ) as unknown as ReturnType<
	typeof vi.fn< ( hostname: string, options: { all: true } ) => Promise< LookupAddress[] > >
>;
beforeEach( () => {
	mockLookup.mockResolvedValue( [ { address: '93.184.216.34', family: 4 } ] );
} );

function serve(
	body: Iterable< Buffer > | Readable = [ Buffer.from( '{}' ) ],
	statusCode = 200,
	headers = {}
) {
	const response = Object.assign( body instanceof Readable ? body : Readable.from( body ), {
		statusCode,
		headers,
	} ) as IncomingMessage;
	const get = vi.spyOn( https, 'get' ).mockImplementation( ( ( _url, options, callback ) => {
		queueMicrotask( () => callback!( response ) );
		options.signal!.addEventListener( 'abort', () => response.destroy( options.signal!.reason ), {
			once: true,
		} );
		return new EventEmitter();
	} ) as typeof https.get );
	return { response, get };
}

describe( 'Blueprint downloads', () => {
	it( 'downloads a public HTTPS URL and pins the resolved address', async () => {
		const { get } = serve();
		await expect( downloadBlueprint( 'https://example.com/blueprint.json' ) ).resolves.toEqual(
			Buffer.from( '{}' )
		);
		const options = get.mock.calls[ 0 ][ 1 ] as https.RequestOptions;
		const callback = vi.fn();
		options.lookup!( 'example.com', {}, callback );
		expect( callback ).toHaveBeenCalledWith( null, '93.184.216.34', 4 );
		expect( options.agent ).toBe( false );
	} );

	it.each( [ 'https://93.184.216.34/a', 'https://[2606:4700:4700::1111]/a' ] )(
		'downloads a public IP URL: %s',
		async ( url ) => {
			serve();
			await expect( downloadBlueprint( url ) ).resolves.toEqual( Buffer.from( '{}' ) );
		}
	);

	it( 'follows a public HTTPS redirect', async () => {
		const { get } = serve();
		get.mockImplementationOnce( ( ( _url, _options, callback ) => {
			queueMicrotask( () =>
				callback!(
					Object.assign( Readable.from( [] ), {
						statusCode: 302,
						headers: { location: 'https://cdn.example.com/bundle.zip' },
					} ) as IncomingMessage
				)
			);
			return new EventEmitter();
		} ) as typeof https.get );
		await expect( downloadBlueprint( 'https://example.com/a' ) ).resolves.toEqual(
			Buffer.from( '{}' )
		);
		expect( mockLookup ).toHaveBeenLastCalledWith( 'cdn.example.com', { all: true } );
		expect( get ).toHaveBeenCalledTimes( 2 );
	} );

	it.each( [
		'http://example.com/a',
		'https://127.0.0.1/a',
		'https://[::1]/a',
		'https://[::ffff:127.0.0.1]/a',
		'https://user:pass@example.com/a',
	] )( 'refuses %s before connecting', async ( url ) => {
		const { get } = serve();
		await expect( downloadBlueprint( url ) ).rejects.toThrow();
		expect( get ).not.toHaveBeenCalled();
	} );

	it.each( [
		'10.0.0.1',
		'172.16.0.1',
		'192.168.1.1',
		'169.254.169.254',
		'100.64.0.1',
		'fc00::1',
		'fe80::1',
		'2002:7f00:1::',
	] )( 'refuses a hostname resolving to %s', async ( address ) => {
		mockLookup.mockResolvedValue( [ { address, family: address.includes( ':' ) ? 6 : 4 } ] );
		const { get } = serve();
		await expect( downloadBlueprint( 'https://example.com/a' ) ).rejects.toThrow();
		expect( get ).not.toHaveBeenCalled();
	} );

	it( 'refuses mixed public and private DNS answers', async () => {
		mockLookup.mockResolvedValue( [
			{ address: '93.184.216.34', family: 4 },
			{ address: '127.0.0.1', family: 4 },
		] );
		const { get } = serve();
		await expect( downloadBlueprint( 'https://example.com/a' ) ).rejects.toThrow();
		expect( get ).not.toHaveBeenCalled();
	} );

	it.each( [ 'https://127.0.0.1/a', 'http://example.com/a' ] )(
		'checks redirect destination %s',
		async ( location ) => {
			const { get, response } = serve( [], 302, { location } );
			await expect( downloadBlueprint( 'https://example.com/a' ) ).rejects.toThrow();
			expect( get ).toHaveBeenCalledTimes( 1 );
			expect( response.destroyed ).toBe( true );
		}
	);

	it( 'caps redirect loops', async () => {
		const get = vi.spyOn( https, 'get' ).mockImplementation( ( ( _url, _options, callback ) => {
			queueMicrotask( () =>
				callback!(
					Object.assign( Readable.from( [] ), {
						statusCode: 302,
						headers: { location: '/again' },
					} ) as IncomingMessage
				)
			);
			return new EventEmitter();
		} ) as typeof https.get );
		await expect( downloadBlueprint( 'https://example.com/a' ) ).rejects.toThrow( 'Too many' );
		expect( get ).toHaveBeenCalledTimes( 6 );
	} );

	it.each( [ true, false ] )(
		'caps downloads with content-length present: %s',
		async ( declared ) => {
			let chunks = 0;
			const body = ( function* () {
				while ( chunks < 100 ) {
					chunks++;
					yield Buffer.alloc( 1024 * 1024 );
				}
			} )();
			const { response } = serve( body, 200, declared ? { 'content-length': '104857600' } : {} );
			const rejected = await downloadBlueprint( 'https://example.com/a' ).then(
				() => false,
				( error: Error ) => error.message.includes( 'too large' )
			);
			expect( rejected ).toBe( true );
			expect( response.destroyed ).toBe( true );
			expect( chunks ).toBeLessThan( 100 );
		}
	);

	it( 'times out a stalled body', async () => {
		vi.useFakeTimers();
		// Use a controllable timeout signal because Node's native timeout uses internal timers.
		const controller = new AbortController();
		vi.spyOn( AbortSignal, 'timeout' ).mockImplementation( ( ms ) => {
			setTimeout( () => controller.abort( new Error( 'timed out' ) ), ms );
			return controller.signal;
		} );
		const { response } = serve( new Readable( { read() {} } ) );
		const result = expect( downloadBlueprint( 'https://example.com/a' ) ).rejects.toThrow(
			'timed out'
		);
		await vi.advanceTimersByTimeAsync( 30000 );
		await result;
		expect( response.destroyed ).toBe( true );
	} );

	it( 'rejects HTTP errors', async () => {
		serve( [], 404 );
		await expect( downloadBlueprint( 'https://example.com/a' ) ).rejects.toThrow( 'HTTP 404' );
	} );
} );
