import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { pipeline } from 'node:stream';
import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { isLoopbackHost } from '../site-agent';
import { forwardSsh, openSsh } from './shell';
import { connection } from './sites';
import type { SshSite } from './descriptor';
import type { AddressInfo } from 'node:net';

type Handler = ( request: http.IncomingMessage, response: http.ServerResponse ) => void;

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
 * Passes requests on to a site whose address only its server can open, through SSH, with the site's
 * own address as the host. Undefined for a site this computer opens itself.
 */
function siteForward( site: SshSite ) {
	const { origin, protocol, hostname, host, port } = new URL( site.url );
	if ( protocol !== 'http:' || ! isLoopbackHost( hostname ) ) {
		return undefined;
	}
	const target = connection( site );
	const connect = async () => {
		// Requests share one connection, opened again once it closes. Windows' OpenSSH can't share.
		if ( process.platform !== 'win32' ) {
			await ( await openSsh( target, { keep: true } ) ).close();
		}
		return forwardSsh( target, `${ hostname }:${ port || 80 }` );
	};
	const forward = async (
		request: http.IncomingMessage,
		response: http.ServerResponse,
		path: string
	) => {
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
		try {
			const tunnel = await connect();
			const forwarded = http.request(
				{
					path,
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
	};
	return { origin, host, port: Number( port || 80 ), forward };
}

async function listen( handler: Handler, port: number, host: string ) {
	const server = http.createServer( handler );
	server.listen( port, host );
	await once( server, 'listening' );
	server.unref();
	return server;
}

/**
 * Starts an HTTP proxy on this computer, for a browser that shows a site whose address only its
 * server can open. Requests for the site go through SSH; others are sent to HTTPS, which the
 * browser opens itself. Resolves undefined for a site this computer opens itself.
 */
export async function startPreviewProxy( site: SshSite ): Promise< PreviewProxy | undefined > {
	const tunnel = siteForward( site );
	if ( ! tunnel ) {
		return undefined;
	}
	const username = 'studio';
	const password = randomBytes( 32 ).toString( 'hex' );
	const authorization = `Basic ${ Buffer.from( `${ username }:${ password }` ).toString(
		'base64'
	) }`;
	const server = await listen(
		( request, response ) => {
			if ( request.headers[ 'proxy-authorization' ] !== authorization ) {
				response.writeHead( 407, { 'Proxy-Authenticate': 'Basic realm="Studio"' } ).end();
				return;
			}
			if ( ! URL.canParse( request.url ?? '' ) ) {
				response.writeHead( 400 ).end();
				return;
			}
			const requested = new URL( request.url! );
			if ( requested.origin !== tunnel.origin ) {
				requested.protocol = 'https:';
				response.writeHead( 307, { Location: requested.href } ).end();
				return;
			}
			void tunnel.forward( request, response, requested.pathname + requested.search );
		},
		0,
		'127.0.0.1'
	);
	return { port: ( server.address() as AddressInfo ).port, username, password };
}

// The sites open at their own address on this computer, by port.
const openPorts = new Map< number, { site: string; keep: () => void; close: () => void } >();

/**
 * Makes a site whose address only its server can open answer at the same address on this computer,
 * for any browser here. WordPress puts its address in every link, so no other port would do. It
 * stops once nothing asked for the site for `idleMs`, which frees the port for a local site.
 * Does nothing for a site this computer opens itself.
 */
export async function openSiteAddress( site: SshSite, idleMs = 10 * 60_000 ): Promise< void > {
	const tunnel = siteForward( site );
	if ( ! tunnel ) {
		return;
	}
	const { port } = tunnel;
	const current = openPorts.get( port );
	if ( current?.site === site.id ) {
		current.keep();
		return;
	}
	current?.close();
	const servers: http.Server[] = [];
	const close = () => {
		clearTimeout( idle );
		servers.splice( 0 ).forEach( ( server ) => server.close() );
		if ( openPorts.get( port )?.close === close ) {
			openPorts.delete( port );
		}
	};
	const idle = setTimeout( close, idleMs ).unref();
	const handler: Handler = ( request, response ) => {
		idle.refresh();
		response.on( 'close', () => servers.length && idle.refresh() );
		// A web page can point a name of its own at this computer; WordPress may not check for that.
		if ( request.headers.host !== tunnel.host ) {
			response.writeHead( 403 ).end();
			return;
		}
		void tunnel.forward( request, response, request.url ?? '/' );
	};
	openPorts.set( port, { site: site.id, keep: () => idle.refresh(), close } );
	try {
		// `localhost` can mean either address.
		for ( const address of [ '127.0.0.1', '::1' ] ) {
			servers.push( await listen( handler, port, address ) );
		}
	} catch ( error ) {
		const { code } = error as NodeJS.ErrnoException;
		if ( servers.length && ( code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT' ) ) {
			// This computer has no IPv6.
			return;
		}
		close();
		throw code === 'EADDRINUSE'
			? new RemoteSiteError(
					sprintf(
						// translators: %d: a port number, such as 8881
						__(
							'The site opens on port %d, which something else on this computer is using. If it’s a local site, stop it and try again.'
						),
						port
					),
					'ssh_forward'
			  )
			: error;
	}
}
