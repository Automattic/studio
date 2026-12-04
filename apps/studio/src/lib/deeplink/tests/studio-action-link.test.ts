import { buildStudioActionLink, parseStudioActionLink } from 'src/lib/deeplink/studio-action-link';

describe( 'Studio action links', () => {
	it( 'round-trips the new site action', () => {
		expect( parseStudioActionLink( buildStudioActionLink( { action: 'new-site' } ) ) ).toEqual( {
			action: 'new-site',
		} );
	} );

	it( 'round-trips a multiline site prompt with Unicode and URL syntax', () => {
		const target = {
			action: 'new-site' as const,
			name: 'Café & Co.',
			prompt: 'Build a café site\nInclude A+B & #1.',
		};
		expect( parseStudioActionLink( buildStudioActionLink( target ) ) ).toEqual( target );
	} );

	it( 'keeps site identifiers separate from URL syntax', () => {
		const target = { action: 'open-site' as const, siteId: 'a/b?c&d=é #1' };
		expect( parseStudioActionLink( buildStudioActionLink( target ) ) ).toEqual( target );
	} );

	it( 'round-trips the pull site action', () => {
		const target = { action: 'pull-site' as const, remoteSiteId: 258331178 };
		expect( buildStudioActionLink( target ) ).toBe(
			'wp-studio://app/v1/pull-site?remoteSiteId=258331178'
		);
		expect( parseStudioActionLink( buildStudioActionLink( target ) ) ).toEqual( target );
	} );

	it.each( [
		'not a URL',
		'https://app/v1/new-site',
		'wp-studio://other/v1/new-site',
		'wp-studio://user@app/v1/new-site',
		'wp-studio://app/v2/new-site',
		'wp-studio://app/v1/new-site?unexpected=1',
		'wp-studio://app/v1/new-site?prompt=+',
		'wp-studio://app/v1/new-site?prompt=test%00',
		'wp-studio://app/v1/new-site?prompt=one&prompt=two',
		'wp-studio://app/v1/new-site?name=one&name=two',
		'wp-studio://app/v1/new-site?name=+&prompt=test',
		'wp-studio://app/v1/new-site?name=test%0Aexample&prompt=test',
		'wp-studio://app/v1/new-site?prompt=one&unexpected=1',
		`wp-studio://app/v1/new-site?prompt=${ 'a'.repeat( 4001 ) }`,
		'wp-studio://app/v1/open-site',
		'wp-studio://app/v1/open-site?id=',
		'wp-studio://app/v1/open-site?id=%20',
		'wp-studio://app/v1/open-site?id=one&id=two',
		'wp-studio://app/v1/open-site?id=one#fragment',
		'wp-studio://app/v1/pull-site',
		'wp-studio://app/v1/pull-site?remoteSiteId=0',
		'wp-studio://app/v1/pull-site?remoteSiteId=12abc',
		'wp-studio://app/v1/pull-site?remoteSiteId=1&remoteSiteId=2',
		'wp-studio://app/v1/pull-site?remoteSiteId=1&id=2',
	] )( 'ignores invalid action links: %s', ( value ) => {
		expect( parseStudioActionLink( value ) ).toBeNull();
	} );
} );
