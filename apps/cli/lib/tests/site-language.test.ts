import { afterEach, expect, it, vi } from 'vitest';
import { getAppLocale } from 'cli/lib/i18n';
import { getPreferredSiteLanguage } from '../site-language';

vi.mock( 'cli/lib/i18n', () => ( { getAppLocale: vi.fn() } ) );

afterEach( () => {
	vi.unstubAllGlobals();
} );

it( 'uses built-in English without requesting translations for a pinned release', async () => {
	vi.mocked( getAppLocale ).mockResolvedValue( 'en' );
	const request = vi.fn().mockResolvedValue( Response.json( { translations: [] } ) );
	vi.stubGlobal( 'fetch', request );

	expect( await getPreferredSiteLanguage( '6.8' ) ).toBe( 'en' );
	expect( request ).not.toHaveBeenCalled();
} );

it( 'matches a non-English locale against translations for the selected release', async () => {
	vi.mocked( getAppLocale ).mockResolvedValue( 'pt-br' );
	const request = vi
		.fn()
		.mockResolvedValue(
			Response.json( { translations: [ { language: 'pt_PT' }, { language: 'pt_BR' } ] } )
		);
	vi.stubGlobal( 'fetch', request );

	expect( await getPreferredSiteLanguage( '6.8' ) ).toBe( 'pt_BR' );
	expect( request ).toHaveBeenCalledWith(
		'https://api.wordpress.org/translations/core/1.0/?version=6.8'
	);
} );
