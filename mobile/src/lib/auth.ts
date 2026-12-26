import { Base64 } from 'js-base64';
import { siteUrl } from './site-url';

export type Credentials = { user_login: string; password: string };
export const authRedirect = 'studio-agents://auth';
const appId = '74b5d638-df9a-4c08-91b3-5ab0748f0037';

export function authorizationUrl( origin: string ): string {
	const url = new URL( '/wp-admin/authorize-application.php', siteUrl( origin ) );
	url.search = new URLSearchParams( {
		app_name: 'WordPress Studio Mobile',
		app_id: appId,
		success_url: authRedirect,
	} )
		.toString()
		.replace( /\+/g, '%20' );
	return url.toString();
}

export function credentials( user_login: string, password: string ): Credentials {
	const login = user_login.trim();
	const secret = password.trim();
	if ( ! login || login.includes( ':' ) || ! secret ) {
		throw new Error( 'Enter a WordPress username and an application password.' );
	}
	return { user_login: login, password: secret };
}

export function parseAuthRedirect(
	value: string,
	expectedOrigin: string
): { status: 'approved'; credentials: Credentials } | { status: 'rejected' } {
	const url = new URL( value );
	if (
		url.protocol !== 'studio-agents:' ||
		url.host !== 'auth' ||
		url.pathname ||
		url.username ||
		url.password ||
		url.hash
	) {
		throw new Error( 'Unexpected sign-in redirect.' );
	}
	const query = url.searchParams;
	if ( query.get( 'success' ) === 'false' ) return { status: 'rejected' };
	const site = query.get( 'site_url' );
	if ( ! site || siteUrl( site ).origin !== expectedOrigin ) {
		throw new Error( 'The sign-in did not come from the selected site.' );
	}
	return {
		status: 'approved',
		credentials: credentials( query.get( 'user_login' ) ?? '', query.get( 'password' ) ?? '' ),
	};
}

export function basicAuth( { user_login, password }: Credentials ): string {
	return `Basic ${ Base64.encode( `${ user_login }:${ password }` ) }`;
}
