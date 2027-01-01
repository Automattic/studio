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
const HOP_HEADERS = [
	'connection',
	'keep-alive',
	'proxy-authorization',
	'proxy-connection',
	'upgrade',
];

// Through SSH, a request looks like one from the server itself, which Studio there signs in as an
// administrator without a password. `Forwarded` tells it that the request comes from elsewhere, so
// the request can't say otherwise. The secret is this computer's, for its own sites.
const OWN_HEADERS = [ 'host', 'forwarded', 'x-forwarded-for', 'x-studio-admin-secret' ];

function withoutHeaders( raw: string[], names: string[] ): string[] {
	return raw.filter(
		( _value, index ) => ! names.includes( raw[ index - ( index % 2 ) ].toLowerCase() )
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
					headers: [
						...withoutHeaders( request.rawHeaders, [ ...HOP_HEADERS, ...OWN_HEADERS ] ),
						'Host',
						host,
						'Forwarded',
						'for=unknown',
						'Connection',
						'close',
					],
					createConnection: () => tunnel.stream,
				},
				( answer ) => {
					response.writeHead(
						answer.statusCode!,
						withoutHeaders( answer.rawHeaders, HOP_HEADERS )
					);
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
interface OpenPort {
	site: string;
	ready: Promise< void >;
	keep: () => void;
	close: () => void;
}
const openPorts = new Map< number, OpenPort >();

// Whether the system has the address: a computer may have no IPv6.
const isMissing = ( { code }: NodeJS.ErrnoException ) =>
	code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT';

async function listenOnPort( handler: Handler, port: number, servers: http.Server[] ) {
	try {
		// macOS lets a server take one address of a port that another app has on all of them, and with
		// it that app's requests. So first see that nothing has the port on every address.
		for ( const address of [ '0.0.0.0', '::' ] ) {
			const probe = await listen(
				( _request, response ) => response.destroy(),
				port,
				address
			).catch( ( error ) => {
				if ( ! isMissing( error ) ) throw error;
			} );
			if ( probe ) {
				probe.close();
				await once( probe, 'close' );
			}
		}
		servers.push( await listen( handler, port, '127.0.0.1' ) );
		// `localhost` can mean either address.
		await listen( handler, port, '::1' ).then(
			( server ) => servers.push( server ),
			( error ) => {
				if ( ! isMissing( error ) ) throw error;
			}
		);
	} catch {
		throw new RemoteSiteError(
			sprintf(
				// translators: %d: a port number, such as 8881
				__(
					'The site opens on port %d, which isn’t available on this computer. If a local site or another app is using it, stop that and try again.'
				),
				port
			),
			'ssh_forward'
		);
	}
}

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
	for ( let current; ( current = openPorts.get( port ) );  ) {
		if ( current.site === site.id ) {
			current.keep();
			return current.ready;
		}
		await current.ready.catch( () => undefined );
		current.close();
	}
	const servers: http.Server[] = [];
	const close = () => {
		clearTimeout( idle );
		servers.splice( 0 ).forEach( ( server ) => server.close() );
		if ( openPorts.get( port )?.close === close ) {
			openPorts.delete( port );
		}
	};
	// A page that is still loading isn't idle, however long it takes.
	let loading = 0;
	const idle = setTimeout( () => ( loading ? idle.refresh() : close() ), idleMs ).unref();
	const keep = () => {
		if ( servers.length ) idle.refresh();
	};
	const handler: Handler = ( request, response ) => {
		loading++;
		response.on( 'close', () => {
			loading--;
			keep();
		} );
		// A web page can point a name of its own at this computer; WordPress may not check for that.
		if ( request.headers.host !== tunnel.host || ! request.url?.startsWith( '/' ) ) {
			response.writeHead( 403 ).end();
			return;
		}
		void tunnel.forward( request, response, request.url );
	};
	const ready = listenOnPort( handler, port, servers );
	openPorts.set( port, { site: site.id, ready, keep, close } );
	try {
		await ready;
	} catch ( error ) {
		close();
		throw error;
	}
}
