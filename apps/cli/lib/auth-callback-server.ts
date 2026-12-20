import http from 'node:http';
import {
	getSignInCallbackPage,
	SIGN_IN_PAGE_ENDPOINT,
	type SignInPageRequest,
} from '@studio/common/lib/wpcom-sign-in-page';
import { __ } from '@wordpress/i18n';
import { LoggerError } from 'cli/logger';

const AUTH_CALLBACK_PATH = '/auth/callback';
// The same address as `studio ui`, which WordPress.com already accepts for Studio's app.
export const AUTH_CALLBACK_PORT = 8081;
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export interface AuthCallbackServer< T > {
	redirectUri: string;
	// Settles once the browser hands back a token and `receive` accepts it, or the sign-in fails.
	result: Promise< T >;
	close(): void;
}

function readBody( request: http.IncomingMessage ): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		let body = '';
		request.setEncoding( 'utf8' );
		request.on( 'data', ( chunk: string ) => {
			body += chunk;
			if ( body.length > 64 * 1024 ) {
				request.destroy();
				reject( new Error( 'Request body too large' ) );
			}
		} );
		request.on( 'end', () => resolve( body ) );
		request.on( 'error', reject );
	} );
}

/**
 * Listens on a port of this computer for WordPress.com to send the browser back after the
 * user approves access, so the login finishes without pasting a token. `receive` checks and
 * stores the token; the page in the browser says whether it worked.
 */
export async function startAuthCallbackServer< T >(
	state: string,
	receive: ( accessToken: string ) => Promise< T >,
	listenPort = AUTH_CALLBACK_PORT
): Promise< AuthCallbackServer< T > > {
	let resolve!: ( value: T ) => void;
	let reject!: ( error: Error ) => void;
	const result = new Promise< T >( ( res, rej ) => {
		resolve = res;
		reject = rej;
	} );
	result.catch( () => undefined );

	let port = 0;
	let handled = false;
	const servers: http.Server[] = [];

	const handle = async ( request: http.IncomingMessage, response: http.ServerResponse ) => {
		// Only this computer's own pages may talk to it, never a site that resolves to it.
		const allowedHosts = [ `localhost:${ port }`, `127.0.0.1:${ port }`, `[::1]:${ port }` ];
		if ( ! allowedHosts.includes( request.headers.host ?? '' ) ) {
			response.writeHead( 403 ).end();
			return;
		}
		const { pathname } = new URL( request.url ?? '/', `http://localhost:${ port }` );
		if ( request.method === 'GET' && pathname === AUTH_CALLBACK_PATH ) {
			response
				.writeHead( 200, {
					'Content-Type': 'text/html; charset=utf-8',
					'Cache-Control': 'no-store',
					'Referrer-Policy': 'no-referrer',
				} )
				.end( getSignInCallbackPage( { returnTo: 'terminal' } ) );
			return;
		}
		if ( request.method !== 'POST' || pathname !== SIGN_IN_PAGE_ENDPOINT ) {
			response.writeHead( 404 ).end();
			return;
		}
		const origin = request.headers.origin;
		if ( origin && ! allowedHosts.some( ( host ) => origin === `http://${ host }` ) ) {
			response.writeHead( 403 ).end();
			return;
		}

		let fields: Partial< Record< keyof SignInPageRequest, unknown > >;
		try {
			fields = JSON.parse( await readBody( request ) );
		} catch {
			response.writeHead( 400 ).end();
			return;
		}
		if ( fields.auth_attempt_id !== state || handled ) {
			response.writeHead( 400 ).end();
			return;
		}
		handled = true;
		if ( typeof fields.token !== 'string' || ! fields.token ) {
			response.writeHead( 400 ).end();
			reject(
				new LoggerError(
					fields.error === 'access_denied'
						? __( 'Access was not approved in the browser.' )
						: __( 'WordPress.com did not send a token back. Please try again.' )
				)
			);
			return;
		}
		try {
			const value = await receive( fields.token );
			response.writeHead( 204 ).end();
			resolve( value );
		} catch ( error ) {
			response.writeHead( 500 ).end();
			reject( error instanceof Error ? error : new Error( String( error ) ) );
		}
	};

	const listen = ( host: string, requestedPort: number ) =>
		new Promise< http.Server >( ( done, fail ) => {
			const server = http.createServer( ( request, response ) => {
				handle( request, response ).catch( () => {
					if ( ! response.headersSent ) response.writeHead( 500 );
					response.end();
				} );
			} );
			server.once( 'error', fail );
			server.listen( requestedPort, host, () => {
				server.off( 'error', fail );
				done( server );
			} );
		} );

	const primary = await listen( '127.0.0.1', listenPort );
	servers.push( primary );
	port = ( primary.address() as { port: number } ).port;
	// Browsers may try `localhost` over IPv6 first.
	try {
		servers.push( await listen( '::1', port ) );
	} catch {
		// No IPv6 loopback, or the port is taken there: browsers fall back to 127.0.0.1.
	}

	const timeout = setTimeout( () => {
		reject( new LoggerError( __( 'Login timed out. Run `studio auth login` to try again.' ) ) );
	}, SIGN_IN_TIMEOUT_MS );

	const close = () => {
		clearTimeout( timeout );
		for ( const server of servers ) {
			server.closeAllConnections();
			server.close();
		}
	};

	return { redirectUri: `http://localhost:${ port }${ AUTH_CALLBACK_PATH }`, result, close };
}
