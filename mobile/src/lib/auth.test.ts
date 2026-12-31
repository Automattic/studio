import { describe, expect, it } from 'vitest';
import { authorizationUrl, parseAuthRedirect } from './auth';

const origin = 'https://example.test';
const success =
	'studio-agents://auth?site_url=https%3A%2F%2Fexample.test%2Fwordpress&user_login=alice%2Btest&password=a+sample+password';

describe( 'WordPress authorization', () => {
	it( 'builds the core authorization URL with a stable application ID', () => {
		const url = new URL( authorizationUrl( origin ) );
		expect( url.pathname ).toBe( '/wp-admin/authorize-application.php' );
		expect( url.searchParams.get( 'app_name' ) ).toBe( 'WordPress Studio Mobile' );
		expect( url.searchParams.get( 'success_url' ) ).toBe( 'studio-agents://auth' );
		expect( url.searchParams.get( 'app_id' ) ).toMatch( /^[\da-f-]{36}$/ );
		expect( new URL( authorizationUrl( 'https://other.test' ) ).searchParams.get( 'app_id' ) ).toBe(
			url.searchParams.get( 'app_id' )
		);
	} );

	it( 'decodes an approved redirect for the selected origin', () => {
		expect( parseAuthRedirect( success, origin ) ).toEqual( {
			status: 'approved',
			credentials: { user_login: 'alice+test', password: 'a sample password' },
		} );
	} );

	it( 'handles a rejection with no credentials', () => {
		expect( parseAuthRedirect( 'studio-agents://auth?success=false', origin ) ).toEqual( {
			status: 'rejected',
		} );
	} );

	it( 'refuses an unexpected callback or site origin', () => {
		expect( () => parseAuthRedirect( success, 'https://other.test' ) ).toThrow( 'selected site' );
		expect( () => parseAuthRedirect( success.replace( '://auth', '://other' ), origin ) ).toThrow(
			'Unexpected sign-in redirect'
		);
	} );
} );
