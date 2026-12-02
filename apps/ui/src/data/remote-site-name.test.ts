import { describe, expect, it } from 'vitest';
import { getRemoteSiteName } from './remote-site-name';

describe( 'getRemoteSiteName', () => {
	it( 'prefers the site name', () => {
		expect( getRemoteSiteName( { name: ' Lente ', url: 'https://lente.blog' } ) ).toBe( 'Lente' );
	} );

	it( 'falls back to the hostname', () => {
		expect( getRemoteSiteName( { name: '', url: 'https://lente.blog/path' } ) ).toBe(
			'lente.blog'
		);
	} );

	it( 'keeps an address that is not a URL', () => {
		expect( getRemoteSiteName( { name: '', url: 'lente.space.fast' } ) ).toBe( 'lente.space.fast' );
	} );

	it( 'names a site with neither a name nor an address', () => {
		expect( getRemoteSiteName( { name: '', url: '' } ) ).toBe( 'WordPress site' );
		expect( getRemoteSiteName( { name: null, url: null } ) ).toBe( 'WordPress site' );
	} );
} );
