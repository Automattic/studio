import { describe, expect, it } from 'vitest';
import { getSyncBlogId, getSyncSiteTracksProps, getSyncType } from '../sync-type';

describe( 'getSyncType', () => {
	it( 'reports Pressable sites', () => {
		expect( getSyncType( { isPressable: true } ) ).toBe( 'pressable' );
	} );

	it( 'reports WordPress.com sites', () => {
		expect( getSyncType( { isPressable: false } ) ).toBe( 'wpcom' );
	} );

	// The deep-link connect path builds a placeholder site with `isPressable`
	// hardcoded false, so callers pass `undefined` rather than let a fabricated
	// value masquerade as an observed one.
	it( 'reports `unknown` when the site is not available at emit time', () => {
		expect( getSyncType( undefined ) ).toBe( 'unknown' );
	} );
} );

describe( 'getSyncBlogId', () => {
	it( "is a WordPress.com site's id", () => {
		expect( getSyncBlogId( { id: 42, isPressable: false } ) ).toBe( 42 );
		expect( getSyncBlogId( { id: '42' }, 'wpcom' ) ).toBe( 42 );
	} );

	it.each( [
		[ 'a Pressable site', { id: 42, isPressable: true }, 'wpcom' ],
		[ "another provider's site", { id: 42 }, 'ssh' ],
		[ 'a site without a numeric id', { id: 'example.com' }, 'wpcom' ],
		[ 'a site without an id', {}, 'wpcom' ],
		[ 'an unknown site', undefined, 'wpcom' ],
	] as const )( 'is undefined for %s', ( _label, site, provider ) => {
		expect( getSyncBlogId( site, provider ) ).toBeUndefined();
	} );
} );

describe( 'getSyncSiteTracksProps', () => {
	it( 'sends blog_id for a WordPress.com site', () => {
		expect( getSyncSiteTracksProps( { id: 42, isPressable: false } ) ).toEqual( {
			sync_type: 'wpcom',
			blog_id: 42,
		} );
	} );

	it( 'leaves blog_id off for a Pressable site', () => {
		expect( getSyncSiteTracksProps( { id: 42, isPressable: true } ) ).toEqual( {
			sync_type: 'pressable',
		} );
	} );
} );
