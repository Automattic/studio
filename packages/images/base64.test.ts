import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from './index';

describe( 'base64', () => {
	it( 'encodes only the requested byte range, with standard padding', () => {
		const bytes = new Uint8Array( [ 42, 251, 255, 17 ] );
		expect( toBase64( bytes.subarray( 1, 3 ) ) ).toBe( '+/8=' );
		expect( toBase64( bytes.subarray( 1, 2 ) ) ).toBe( '+w==' );
		expect( toBase64( bytes.subarray( 1, 1 ) ) ).toBe( '' );
	} );

	it( 'round-trips every byte value across chunk boundaries', () => {
		const bytes = Uint8Array.from( { length: 65537 }, ( _, i ) => i % 256 );
		expect( fromBase64( toBase64( bytes ) ) ).toStrictEqual( bytes );
	} );

	it( 'allows whitespace and missing padding', () => {
		expect( fromBase64( ' +/\n8\t' ) ).toStrictEqual( new Uint8Array( [ 251, 255 ] ) );
		expect( fromBase64( '' ) ).toStrictEqual( new Uint8Array() );
	} );

	it.each( [ 'A', 'YQ=', 'YQ===', 'YQ==!', '-_8=' ] )( 'rejects invalid input %s', ( text ) => {
		expect( () => fromBase64( text ) ).toThrow(
			expect.objectContaining( { name: 'InvalidCharacterError' } )
		);
	} );
} );
