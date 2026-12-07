import { describe, expect, it } from 'vitest';
import { toBrowserCookie, toElectronCookie } from 'src/modules/ai-agent/preview-cookies';
import type { Cookie } from 'electron';

describe( 'preview cookies', () => {
	it( 'keeps a sign-in cookie the same both ways', () => {
		const electronCookie: Cookie = {
			name: 'wordpress_logged_in',
			value: 'token',
			domain: '.wordpress.com',
			hostOnly: false,
			path: '/',
			secure: true,
			httpOnly: true,
			session: false,
			expirationDate: 1_900_000_000,
			sameSite: 'lax',
		};

		const browserCookie = toBrowserCookie( electronCookie );

		expect( browserCookie ).toEqual( {
			name: 'wordpress_logged_in',
			value: 'token',
			domain: '.wordpress.com',
			path: '/',
			expires: 1_900_000_000,
			httpOnly: true,
			secure: true,
			sameSite: 'Lax',
		} );
		expect( toElectronCookie( browserCookie! ) ).toEqual( {
			url: 'https://wordpress.com/',
			name: 'wordpress_logged_in',
			value: 'token',
			domain: '.wordpress.com',
			path: '/',
			secure: true,
			httpOnly: true,
			expirationDate: 1_900_000_000,
			sameSite: 'lax',
		} );
	} );

	it( 'keeps a host-only session cookie host-only and ending with the session', () => {
		const browserCookie = toBrowserCookie( {
			name: 'wp-settings',
			value: '1',
			domain: 'localhost',
			hostOnly: true,
			path: '/wp-admin',
			secure: false,
			httpOnly: false,
			session: true,
			sameSite: 'unspecified',
		} );

		expect( browserCookie ).toMatchObject( { domain: 'localhost', expires: -1 } );
		expect( browserCookie ).not.toHaveProperty( 'sameSite' );
		const electronCookie = toElectronCookie( browserCookie! );
		expect( electronCookie.url ).toBe( 'http://localhost/wp-admin' );
		expect( electronCookie ).not.toHaveProperty( 'domain' );
		expect( electronCookie ).not.toHaveProperty( 'expirationDate' );
	} );
} );
