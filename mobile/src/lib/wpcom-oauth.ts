export const wpcomRedirect = 'wp-studio://auth';
export const wpcomApi = 'https://public-api.wordpress.com';
const defaultLifetimeSeconds = 14 * 24 * 60 * 60;

export function wpcomAuthorizationUrl( state: string ) {
	const url = new URL( `${ wpcomApi }/oauth2/authorize` );
	url.search = new URLSearchParams( {
		response_type: 'token',
		client_id: '95109',
		redirect_uri: wpcomRedirect,
		scope: 'global',
		state,
	} ).toString();
	return url.href;
}

export function parseWpcomRedirect( redirect: string, expectedState: string ) {
	const invalid = () => new Error( 'WordPress.com returned an invalid sign-in.' );
	const [ target, fragment, extra ] = redirect.split( '#' );
	if ( target !== wpcomRedirect || ! fragment || extra !== undefined ) throw invalid();
	const params = new URLSearchParams( fragment );
	if (
		! expectedState ||
		params.getAll( 'state' ).length !== 1 ||
		params.get( 'state' ) !== expectedState
	) {
		throw invalid();
	}
	if ( params.has( 'error' ) ) {
		throw new Error(
			params.get( 'error' ) === 'access_denied'
				? 'WordPress.com sign-in was declined.'
				: 'WordPress.com sign-in failed.'
		);
	}
	const token = params.get( 'access_token' )?.trim();
	if ( params.getAll( 'access_token' ).length !== 1 || ! token || /\s/.test( token ) )
		throw invalid();
	const expiresIn = Number( params.get( 'expires_in' ) ?? defaultLifetimeSeconds );
	const expiresAt = Date.now() + expiresIn * 1000;
	if ( ! Number.isFinite( expiresAt ) || expiresIn <= 0 ) throw invalid();
	return { token, expiresAt };
}
