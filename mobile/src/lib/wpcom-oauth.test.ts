import { afterEach, expect, it, vi } from 'vitest';
import { parseWpcomRedirect, wpcomAuthorizationUrl } from './wpcom-oauth';

const callback = 'wp-studio://auth';

afterEach( () => vi.useRealTimers() );

it( 'uses the WordPress Studio implicit OAuth client', () => {
	const url = new URL( wpcomAuthorizationUrl( 'request-state' ) );
	expect( url.origin + url.pathname ).toBe( 'https://public-api.wordpress.com/oauth2/authorize' );
	expect( Object.fromEntries( url.searchParams ) ).toEqual( {
		response_type: 'token',
		client_id: '95109',
		redirect_uri: callback,
		scope: 'global',
		state: 'request-state',
	} );
} );

it( 'accepts an unexpired fragment token with matching state', () => {
	vi.useFakeTimers().setSystemTime( 1000 );
	expect(
		parseWpcomRedirect(
			`${ callback }#access_token=abc%2B123&expires_in=60&state=expected`,
			'expected'
		)
	).toEqual( { token: 'abc+123', expiresAt: 61000 } );
} );

it.each( [
	[ `${ callback }#access_token=abc&expires_in=60&state=wrong`, 'invalid sign-in' ],
	[ `${ callback }#expires_in=60&state=expected`, 'invalid sign-in' ],
	[ `${ callback }#access_token=abc&expires_in=60&state=expected&state=wrong`, 'invalid sign-in' ],
	[ `${ callback }#error=access_denied&state=expected`, 'declined' ],
	[ 'wp-studio://other#access_token=abc&expires_in=60&state=expected', 'invalid sign-in' ],
	[ `${ callback }?access_token=abc&expires_in=60&state=expected`, 'invalid sign-in' ],
] )( 'rejects %s', ( url, error ) => {
	expect( () => parseWpcomRedirect( url, 'expected' ) ).toThrow( error );
} );
