import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_LOCALE, getLocaleData, isSupportedLocale, supportedLocales } from '../locale';

function readCatalog( locale: string ) {
	const file = path.join( __dirname, '../../translations', `studio-${ locale }.jed.json` );
	return JSON.parse( readFileSync( file, 'utf8' ) ).locale_data;
}

describe( 'getLocaleData', () => {
	it.each( supportedLocales.filter( ( locale ) => locale !== DEFAULT_LOCALE ) )(
		'loads the catalog for %s',
		async ( locale ) => {
			expect( await getLocaleData( locale ) ).toEqual( readCatalog( locale ) );
		}
	);

	it( 'returns null for English, which needs no catalog', async () => {
		expect( await getLocaleData( DEFAULT_LOCALE ) ).toBeNull();
	} );

	it.each( [ 'mi-NZ', 'constructor', '__proto__', '../studio-ar' ] )(
		'returns null for unsupported locale %s',
		async ( locale ) => {
			expect( isSupportedLocale( locale ) ).toBe( false );
			expect( await getLocaleData( locale ) ).toBeNull();
		}
	);
} );
