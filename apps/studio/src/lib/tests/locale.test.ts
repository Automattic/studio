/**
 * @vitest-environment node
 */
import { app } from 'electron';
import { vi } from 'vitest';
import { getSupportedLocale } from 'src/lib/locale-node';

vi.mocked( app ).getLocale = vi.fn();

function mockAppLocale( language: string ) {
	vi.mocked( app.getLocale ).mockReturnValue( language );
}

describe( 'getSupportedLocale', () => {
	it( 'converts a language-region pair to a glotpress locale slug', () => {
		mockAppLocale( 'en-US' );

		expect( getSupportedLocale() ).toBe( 'en' );
	} );

	it( 'returns English if app locale is unsupported', () => {
		mockAppLocale( 'mi-NZ' );

		expect( getSupportedLocale() ).toBe( 'en' );
	} );

	it( 'returns zh-cn variant', () => {
		mockAppLocale( 'zh-cn' );

		expect( getSupportedLocale() ).toBe( 'zh-cn' );
	} );

	it( 'returns zh-tw variant', () => {
		mockAppLocale( 'zh-tw' );

		expect( getSupportedLocale() ).toBe( 'zh-tw' );
	} );

	it( 'returns the Simplified Chinese zh-cn option when the user preference is zh-Hans', () => {
		mockAppLocale( 'zh-Hans' );
		expect( getSupportedLocale() ).toBe( 'zh-cn' );
	} );

	it( 'returns the Traditional Chinese zh-tw option when the user preference is zh-Hant', () => {
		mockAppLocale( 'zh-Hant' );
		expect( getSupportedLocale() ).toBe( 'zh-tw' );
	} );
} );
