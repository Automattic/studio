import { buildStudioActionLink, parseStudioActionLink } from 'src/lib/deeplink/studio-action-link';

describe( 'Studio action links', () => {
	it( 'round-trips the new site action', () => {
		expect( parseStudioActionLink( buildStudioActionLink( { action: 'new-site' } ) ) ).toEqual( {
			action: 'new-site',
		} );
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

	it( 'round-trips the connect SSH site action', () => {
		const target = {
			action: 'connect-ssh-site' as const,
			server: 'deploy@example.com',
			port: 2222,
			path: '/srv/www/example',
			wpUser: 'admin@example.com',
		};
		expect( parseStudioActionLink( buildStudioActionLink( target ) ) ).toEqual( target );
		expect(
			parseStudioActionLink( 'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com' )
		).toEqual( { action: 'connect-ssh-site', server: 'deploy@example.com' } );
	} );

	it.each( [
		'not a URL',
		'https://app/v1/new-site',
		'wp-studio://other/v1/new-site',
		'wp-studio://user@app/v1/new-site',
		'wp-studio://app/v2/new-site',
		'wp-studio://app/v1/new-site?unexpected=1',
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
		'wp-studio://app/v1/connect-ssh-site',
		'wp-studio://app/v1/connect-ssh-site?server=example.com',
		'wp-studio://app/v1/connect-ssh-site?server=-oProxyCommand=x@example.com',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@-example.com',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com%20-p',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&server=root@example.com',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&key=~/.ssh/id',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&port=0',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&port=022',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&port=65536',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&path=/',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&path=srv/www',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&path=/srv%0Aid',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&wpUser=',
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&wpUser=%20',
		`wp-studio://app/v1/connect-ssh-site?server=deploy@example.com&wpUser=${ 'a'.repeat( 256 ) }`,
		'wp-studio://app/v1/connect-ssh-site?server=deploy@example.com#fragment',
	] )( 'ignores invalid action links: %s', ( value ) => {
		expect( parseStudioActionLink( value ) ).toBeNull();
	} );
} );
