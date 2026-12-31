import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { pipeline } from 'node:stream';
import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { isLoopbackHost } from '../site-agent';
import { forwardSsh, openSsh } from './shell';
import { connection } from './sites';
import type { SshSite } from './descriptor';
import type { AddressInfo } from 'node:net';

export interface PreviewProxy {
	port: number;
	// What the browser signs in to the proxy with, so no other program here reaches the site.
	username: string;
	password: string;
}

// These describe one connection, so a proxy doesn't pass them on.
const HOP_HEADERS = [ 'connection', 'keep-alive', 'proxy-authorization', 'proxy-connection' ];

function withoutHopHeaders( raw: string[] ): string[] {
	return raw.filter(
		( _value, index ) => ! HOP_HEADERS.includes( raw[ index - ( index % 2 ) ].toLowerCase() )
	);
}

/**
 * Starts an HTTP proxy on this computer, for a browser that shows a site whose address only its
 * server can open. Requests for the site go through SSH, with the site's own address as the host;
 * others are sent to HTTPS, which the browser opens itself. Resolves undefined for a site this computer opens itself.
 */
export async function startPreviewProxy( site: SshSite ): Promise< PreviewProxy | undefined > {
	const { origin, protocol, hostname, port } = new URL( site.url );
	if ( protocol !== 'http:' || ! isLoopbackHost( hostname ) ) {
		return undefined;
	}
	const target = connection( site );
	const username = 'studio';
	const password = randomBytes( 32 ).toString( 'hex' );
	const authorization = `Basic ${ Buffer.from( `${ username }:${ password }` ).toString(
		'base64'
	) }`;

	const connect = async () => {
		// Requests share one connection, opened again once it closes. Windows' OpenSSH can't share.
		if ( process.platform !== 'win32' ) {
			await ( await openSsh( target, { keep: true } ) ).close();
		}
		return forwardSsh( target, `${ hostname }:${ port || 80 }` );
	};

	const server = http.createServer( async ( request, response ) => {
		const fail = ( error: unknown ) => {
			if ( response.headersSent ) {
				response.destroy();
				return;
			}
			response.writeHead( 502, { 'Content-Type': 'text/plain; charset=utf-8' } );
			response.end(
				error instanceof RemoteSiteError ? error.message : __( 'Could not reach the site.' )
			);
		};
		if ( request.headers[ 'proxy-authorization' ] !== authorization ) {
			response.writeHead( 407, { 'Proxy-Authenticate': 'Basic realm="Studio"' } ).end();
			return;
		}
		try {
			const requested = new URL( request.url ?? '' );
			if ( requested.origin !== origin ) {
				requested.protocol = 'https:';
				response.writeHead( 307, { Location: requested.href } ).end();
				return;
			}
			const tunnel = await connect();
			const forwarded = http.request(
				{
					path: requested.pathname + requested.search,
					method: request.method,
					headers: [ ...withoutHopHeaders( request.rawHeaders ), 'Connection', 'close' ],
					createConnection: () => tunnel.stream,
				},
				( answer ) => {
					response.writeHead( answer.statusCode!, withoutHopHeaders( answer.rawHeaders ) );
					pipeline( answer, response, () => undefined );
				}
			);
			forwarded.on( 'error', ( error ) => {
				tunnel.stream.destroy();
				void tunnel.failure.then( ( failure ) => fail( failure ?? error ) );
			} );
			response.on( 'close', () => forwarded.destroy() );
			pipeline( request, forwarded, () => undefined );
		} catch ( error ) {
			fail( error );
		}
	} );
	server.listen( 0, '127.0.0.1' );
	await once( server, 'listening' );
	server.unref();
	return { port: ( server.address() as AddressInfo ).port, username, password };
}
