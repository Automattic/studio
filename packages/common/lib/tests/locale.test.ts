import { isSupportedLocale, supportedLocales } from '../locale';
import { getLocaleDataAsync } from '../locale-data-async';
import { getLocaleData } from '../locale-data';

describe( 'asynchronous locale data', () => {
	it.each( supportedLocales )( 'loads the existing catalog for %s', async ( locale ) => {
		expect( await getLocaleDataAsync( locale ) ).toEqual( getLocaleData( locale ) );
	} );

	it.each( [ 'mi-NZ', 'constructor', '__proto__', '../studio-ar' ] )(
		'returns null for unsupported locale %s',
		async ( locale ) => {
			expect( isSupportedLocale( locale ) ).toBe( false );
			expect( await getLocaleDataAsync( locale ) ).toBeNull();
		}
	);
} );
