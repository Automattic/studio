import http from 'node:http';
import { __ } from '@wordpress/i18n';
import { LoggerError } from 'cli/logger';

const AUTH_CALLBACK_PATH = '/auth/callback';
const TOKEN_PATH = '/auth/token';
// The same address as `studio ui`, which WordPress.com already accepts for Studio's app.
export const AUTH_CALLBACK_PORT = 8081;
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export interface AuthCallbackServer< T > {
	redirectUri: string;
	// Settles once the browser hands back a token and `receive` accepts it, or the sign-in fails.
	result: Promise< T >;
	close(): void;
}

// WordPress.com sends the token in the URL fragment, which never reaches a server, so the page
// reads it and posts it back to the CLI.
function callbackPage() {
	const strings = {
		working: __( 'Logging you in to WordPress Studio…' ),
		done: __( 'You are logged in. You can close this tab and return to your terminal.' ),
		failed: __( 'Login failed. Return to your terminal and try again.' ),
	};
	return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>WordPress Studio</title>
<style>:root{color-scheme:light dark}body{font-family:-apple-system,system-ui,sans-serif;padding:2rem;line-height:1.5}</style>
</head><body><p id="msg"></p><script>
(function(){
	var strings=${ JSON.stringify( strings ).replace( /</g, '\\u003c' ) };
	var msg=document.getElementById('msg');
	msg.textContent=strings.working;
	var params=new URLSearchParams(location.hash.slice(1));
	history.replaceState(null,'',location.pathname);
	fetch(${ JSON.stringify(
		TOKEN_PATH
	) },{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({access_token:params.get('access_token'),error:params.get('error'),state:params.get('state')})})
		.then(function(r){msg.textContent=r.ok?strings.done:strings.failed;})
		.catch(function(){msg.textContent=strings.failed;});
})();
</script></body></html>`;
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
				.end( callbackPage() );
			return;
		}
		if ( request.method !== 'POST' || pathname !== TOKEN_PATH ) {
			response.writeHead( 404 ).end();
			return;
		}
		const origin = request.headers.origin;
		if ( origin && ! allowedHosts.some( ( host ) => origin === `http://${ host }` ) ) {
			response.writeHead( 403 ).end();
			return;
		}

		let fields: { access_token?: unknown; error?: unknown; state?: unknown };
		try {
			fields = JSON.parse( await readBody( request ) );
		} catch {
			response.writeHead( 400 ).end();
			return;
		}
		if ( fields.state !== state || handled ) {
			response.writeHead( 400 ).end();
			return;
		}
		handled = true;
		if ( typeof fields.access_token !== 'string' || ! fields.access_token ) {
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
			const value = await receive( fields.access_token );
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
