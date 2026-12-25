import { describe, expect, it } from 'vitest';
import { compose, crop, decode, encode, imageType, resize } from './index';

const plain = ( width: number, height: number, background?: string ) =>
	compose( { width, height, background } );
const colorAt = ( { data, width }: ReturnType< typeof plain >, x: number, y: number ) => [
	...data.subarray( ( y * width + x ) * 4, ( y * width + x ) * 4 + 4 ),
];

describe( 'files', () => {
	it.each( [ 'image/png', 'image/jpeg', 'image/webp' ] as const )(
		'encodes and decodes %s',
		async ( type ) => {
			const bytes = await encode( plain( 40, 30, '#224466' ), type );
			expect( imageType( bytes ) ).toBe( type );
			const image = await decode( bytes );
			expect( image ).toMatchObject( { width: 40, height: 30 } );
			colorAt( image, 20, 15 ).forEach( ( value, channel ) =>
				expect( Math.abs( value - [ 0x22, 0x44, 0x66, 255 ][ channel ] ) ).toBeLessThan( 6 )
			);
		}
	);

	it( 'refuses other formats', async () => {
		const gif = new TextEncoder().encode( 'GIF89a' );
		expect( imageType( gif ) ).toBeUndefined();
		await expect( decode( gif ) ).rejects.toThrow( /neither a WebP, a PNG nor a JPEG/ );
	} );
} );

describe( 'pixels', () => {
	it.each( [ { width: 2 }, { width: 2, height: 1 } ] )(
		'copies the source pixels independently at the same size %o',
		( size ) => {
			const bytes = new Uint8ClampedArray( [ 99, 1, 2, 3, 0, 4, 5, 6, 125, 88 ] );
			const image = { width: 2, height: 1, data: bytes.subarray( 1, 9 ) };
			const copy = resize( image, size );
			expect( copy ).toEqual( image );
			copy.data[ 0 ] = 255;
			expect( image.data[ 0 ] ).toBe( 1 );
		}
	);

	it( 'keeps the requested size when the source has extra bytes', () => {
		const data = new Uint8ClampedArray( [ 7, 8, 9, 10, 11 ] );
		const copy = resize( { width: 1, height: 1, data }, { width: 1 } );
		expect( [ ...copy.data ] ).toEqual( [ 7, 8, 9, 10 ] );
	} );

	it( 'keeps proportions without a height', () => {
		const image = plain( 400, 300, '#224466' );
		expect( resize( image, { width: 200 } ) ).toMatchObject( { width: 200, height: 150 } );
		expect( resize( image, { width: 50, height: 50 } ) ).toMatchObject( { width: 50, height: 50 } );
	} );

	it( 'crops inside the image', () => {
		const cut = crop( plain( 100, 50 ), { x: 80, y: -5, width: 40.4, height: 20 } );
		expect( cut ).toMatchObject( { width: 20, height: 20 } );
	} );

	it( 'lays images on a canvas, their transparency included', () => {
		const half = plain( 2, 2, '#ffffff' );
		half.data[ 3 ] = 128;
		const drawn = compose( { width: 4, height: 4, background: '#000000' }, [
			{ image: half, x: 0, y: 0 },
			{ image: plain( 4, 4, '#ff0000' ), x: 3, y: -2 },
		] );
		expect( colorAt( drawn, 0, 0 ) ).toEqual( [ 128, 128, 128, 255 ] );
		expect( colorAt( drawn, 1, 1 ) ).toEqual( [ 255, 255, 255, 255 ] );
		expect( colorAt( drawn, 3, 1 ) ).toEqual( [ 255, 0, 0, 255 ] );
		expect( colorAt( drawn, 3, 2 ) ).toEqual( [ 0, 0, 0, 255 ] );
		expect( colorAt( compose( { width: 1, height: 1 } ), 0, 0 ) ).toEqual( [ 0, 0, 0, 0 ] );
	} );
} );
