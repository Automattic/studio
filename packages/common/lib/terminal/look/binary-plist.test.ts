import { parseBinaryPlist, PlistUid } from './binary-plist';
import { bytes, GENERIC_PLIST } from './fixtures';

it( 'reads every kind of value a binary property list holds', () => {
	expect( parseBinaryPlist( bytes( GENERIC_PLIST ) ) ).toEqual( {
		int: 5,
		big: 2 ** 40,
		negative: -3,
		real: 1.5,
		yes: true,
		no: false,
		date: new Date( '2024-01-02T03:04:05Z' ),
		data: new Uint8Array( [ 0, 1, 2 ] ),
		ascii: 'hello',
		unicode: 'héllo ✓',
		long: 'x'.repeat( 20 ),
		list: [ 1, 'two', [ 3 ] ],
		dict: { a: { b: 'c' } },
		uid: new PlistUid( 7 ),
	} );
} );

it( 'refuses what is not a whole binary property list', () => {
	const plist = bytes( GENERIC_PLIST );

	expect( () =>
		parseBinaryPlist( new TextEncoder().encode( '<?xml version="1.0"?><plist/>' ) )
	).toThrow();
	expect( () => parseBinaryPlist( plist.slice( 0, plist.length - 10 ) ) ).toThrow();
	expect( () => parseBinaryPlist( new Uint8Array() ) ).toThrow();
} );
