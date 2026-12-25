import { describe, expect, it } from 'vitest';
import { decodeImageBytes } from './image-bytes';

describe( 'decodeImageBytes', () => {
	it( 'keeps every byte, including null and high bytes', () => {
		const bytes = new Uint8Array( 256 );
		for ( let i = 0; i < bytes.length; i++ ) bytes[ i ] = i;
		expect( decodeImageBytes( btoa( String.fromCharCode( ...bytes ) ) ) ).toStrictEqual( bytes );
	} );

	it( 'accepts whitespace, omitted padding and empty input like atob', () => {
		expect( decodeImageBytes( ' +/\n8\t' ) ).toStrictEqual( new Uint8Array( [ 251, 255 ] ) );
		expect( decodeImageBytes( '' ) ).toHaveLength( 0 );
	} );

	it.each( [ 'QQ=', 'QQ==!', 'Q', 'Q-A_', '🔥' ] )(
		'keeps the browser error for invalid data %s',
		( input ) => {
			expect( () => decodeImageBytes( input ) ).toThrow(
				expect.objectContaining( { name: 'InvalidCharacterError' } )
			);
		}
	);
} );
