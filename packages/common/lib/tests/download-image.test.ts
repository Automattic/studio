// @vitest-environment node
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadImage } from '../download-image';
import type { IncomingHttpHeaders } from 'node:http';

const { get } = vi.hoisted( () => ( { get: vi.fn() } ) );
vi.mock( 'node:https', () => ( { get } ) );

const options = { mimeTypes: [ 'image/png' ], maxBytes: 16 };
const source = 'https://images.example.com/image.png';
const imageBytes = Buffer.from( 'image' );

function respond( statusCode: number, headers: IncomingHttpHeaders, ...chunks: Buffer[] ) {
	get.mockImplementationOnce( ( _url, _options, onResponse ) => {
		onResponse( Object.assign( Readable.from( chunks ), { statusCode, headers } ) );
		return new EventEmitter();
	} );
}

describe( 'downloadImage', () => {
	beforeEach( () => get.mockReset() );

	it( 'returns the bytes of a supported image after a redirect', async () => {
		respond( 302, { location: '/cdn.png' } );
		respond( 200, { 'content-type': 'Image/PNG; charset=binary' }, imageBytes );
		const image = await downloadImage( source, options );
		expect( image ).toEqual( {
			mimeType: 'image/png',
			data: Uint8Array.from( imageBytes ).buffer,
		} );
		expect( get.mock.calls[ 1 ][ 0 ].pathname ).toBe( '/cdn.png' );
	} );

	it( 'downloads an image served on a custom port', async () => {
		respond( 200, { 'content-type': 'image/png' }, imageBytes );
		expect( await downloadImage( 'https://localhost:8443/image.png', options ) ).toEqual( {
			mimeType: 'image/png',
			data: Uint8Array.from( imageBytes ).buffer,
		} );
	} );

	it( 'closes an idle connection', async () => {
		const request = Object.assign( new EventEmitter(), {
			destroy: ( error: Error ) => request.emit( 'error', error ),
		} );
		get.mockReturnValueOnce( request );
		const image = downloadImage( source, options );
		request.emit( 'timeout' );
		await expect( image ).resolves.toBeNull();
	} );

	it( 'rejects URLs with credentials and redirects to non-HTTP schemes', async () => {
		expect(
			await downloadImage( 'https://user:password@localhost/photo.png', options )
		).toBeNull();
		expect( get ).not.toHaveBeenCalled();

		respond( 302, { location: 'file:///photo.png' } );
		expect( await downloadImage( source, options ) ).toBeNull();
		expect( get ).toHaveBeenCalledOnce();
	} );

	it( 'checks the declared size and the actual bytes read', async () => {
		respond( 200, { 'content-type': 'image/png', 'content-length': '17' } );
		expect( await downloadImage( source, options ) ).toBe( 'too-large' );
		respond( 200, { 'content-type': 'image/png' }, Buffer.alloc( 10 ), Buffer.alloc( 7 ) );
		expect( await downloadImage( source, options ) ).toBe( 'too-large' );
	} );

	it( 'rejects pages returned in place of images', async () => {
		respond( 200, { 'content-type': 'text/html' }, Buffer.from( '<html>' ) );
		expect( await downloadImage( source, options ) ).toBeNull();
	} );
} );
