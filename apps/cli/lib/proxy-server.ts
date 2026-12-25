import http from 'http';
import https from 'https';
import { stat } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { createSecureContext } from 'node:tls';
import { domainToASCII } from 'node:url';
import { getConfigPath, readConfig } from '@studio/common/lib/config/store';
import httpProxy from 'http-proxy';
import { generateSiteCertificate } from 'cli/lib/certificate-manager';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// Custom domains resolve to loopback through the hosts file, so the proxy answers only there:
// on every interface, anyone on the network could reach the sites, which trust local callers.
// macOS lets a user listen on ports below 1024 on every interface only, so there the proxy does
// that and closes each connection that doesn't come from this computer.
const LOOPBACK_HOSTS = [ '127.0.0.1', '::1' ];
const LISTEN_ON_ALL_INTERFACES = process.platform === 'darwin';

let httpProxyServers: http.Server[] = [];
let httpsProxyServers: https.Server[] = [];
let isHttpProxyRunning = false;
let isHttpsProxyRunning = false;

const proxy = httpProxy.createProxyServer();

proxy.on( 'error', ( err, req, res ) => {
	console.error( '[Proxy Error]', err.message );
	if ( res && res instanceof http.ServerResponse ) {
		res.writeHead( 502, { 'Content-Type': 'text/plain' } );
		res.end( 'Proxy error: ' + err.message );
	}
} );

function logProxyBindError( err: NodeJS.ErrnoException, port: number ): void {
	console.error( `[Proxy] Error starting ${ port === 443 ? 'HTTPS' : 'HTTP' } server:`, err );

	if ( err.code === 'EACCES' && process.platform === 'linux' ) {
		console.error(
			`[Proxy] EACCES on port ${ port } — binding to privileged ports requires CAP_NET_BIND_SERVICE on Linux.\n` +
				`        Run: sudo setcap 'cap_net_bind_service=+ep' ${ process.execPath }`
		);
	}
}

// Every request looks its site up, so the sites are parsed again only when the file changed.
let cachedSites: { version: string; byHost: Map< string, ConfigSite > } | undefined;

async function readSitesByHost() {
	const { mtimeMs, size } = await stat( getConfigPath() );
	const version = `${ mtimeMs }:${ size }`;
	if ( cachedSites?.version !== version ) {
		const byHost = new Map< string, ConfigSite >();
		for ( const site of ( await readConfig() ).sites ) {
			const host = domainToASCII( site.customDomain ?? '' );
			// Keep the first match when two domains normalize to the same host.
			if ( ! byHost.has( host ) ) {
				byHost.set( host, site );
			}
		}
		cachedSites = { version, byHost };
	}
	return cachedSites.byHost;
}

export async function getSiteByHost( domain: string ) {
	try {
		return ( await readSitesByHost() ).get( domainToASCII( domain ) ) ?? null;
	} catch ( error ) {
		console.error( '[Proxy] Error looking up domain:', error );
		return null;
	}
}

function handleHealthCheck( res: http.ServerResponse ) {
	res.writeHead( 200, { 'Content-Type': 'application/json' } );
	res.end(
		JSON.stringify( {
			status: 'ok',
			http: isHttpProxyRunning,
			https: isHttpsProxyRunning,
			timestamp: Date.now(),
		} )
	);
}

function listen( server: http.Server, port: number, host?: string ): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		server.once( 'error', reject );
		const onListening = () => {
			server.off( 'error', reject );
			resolve();
		};
		if ( host ) {
			server.listen( port, host, onListening );
		} else {
			server.listen( port, onListening );
		}
	} );
}

function isLoopbackAddress( address: string | undefined ): boolean {
	return (
		address === '::1' || !! address?.startsWith( '127.' ) || !! address?.startsWith( '::ffff:127.' )
	);
}

// Prepended so the socket closes before the server parses HTTP or starts a TLS handshake.
function closeNonLocalConnections( server: http.Server ): void {
	server.prependListener( 'connection', ( socket: Socket ) => {
		if ( ! isLoopbackAddress( socket.remoteAddress ) ) {
			socket.destroy();
		}
	} );
}

/**
 * Listens on `port` for connections from this computer only, with servers from `createServer`.
 * On loopback, IPv4 is required; IPv6 is skipped where the system has no `::1`.
 */
export async function listenLocalOnly< T extends http.Server >(
	createServer: () => T,
	port: number
): Promise< T[] > {
	const servers: T[] = [];
	for ( const host of LISTEN_ON_ALL_INTERFACES ? [ undefined ] : LOOPBACK_HOSTS ) {
		const server = createServer();
		closeNonLocalConnections( server );
		try {
			await listen( server, port, host );
			servers.push( server );
		} catch ( error ) {
			const err = error as NodeJS.ErrnoException;
			if ( host === '::1' && ( err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT' ) ) {
				console.warn( `[Proxy] IPv6 loopback unavailable, skipping ${ host }:${ port }` );
				continue;
			}
			logProxyBindError( err, port );
			await Promise.all( servers.map( closeServer ) );
			throw err;
		}
	}
	return servers;
}

function closeServer( server: http.Server ): Promise< void > {
	return new Promise( ( resolve ) => server.close( () => resolve() ) );
}

/**
 * Common handler for both HTTP and HTTPS requests
 */
async function handleProxyRequest(
	req: http.IncomingMessage,
	res: http.ServerResponse,
	isHttps: boolean
) {
	if ( req.url === '/__studio_health' ) {
		return handleHealthCheck( res );
	}

	const host = req.headers.host?.split( ':' )[ 0 ]; // Remove port if present

	if ( ! host ) {
		console.log( '[Proxy] No host header found' );
		res.writeHead( 404, { 'Content-Type': 'text/plain' } );
		res.end( 'No host header found' );
		return;
	}

	const site = await getSiteByHost( host );
	if ( ! site ) {
		console.log( `[Proxy] Domain not found: ${ host }` );
		res.writeHead( 404, { 'Content-Type': 'text/plain' } );
		res.end( `Domain not found: ${ host }` );
		return;
	}

	// Note: We don't check site.running here because that field is not persisted to disk
	// If the site is stopped, the proxy connection to localhost:port will fail naturally

	if ( ! isHttps && site.enableHttps ) {
		res.writeHead( 301, {
			Location: `https://${ host }${ req.url }`,
		} );
		res.end();
		return;
	}

	const headers: Record< string, string > = {};

	if ( isHttps ) {
		headers[ 'X-Forwarded-Proto' ] = 'https';
	}

	proxy.web( req, res, {
		target: `http://localhost:${ site.port }`,
		xfwd: true, // Pass along x-forwarded headers
		headers,
	} );
}

/**
 * Start HTTP proxy server on port 80
 */
async function startHttpProxy(): Promise< void > {
	if ( isHttpProxyRunning ) {
		console.log( '[Proxy] HTTP proxy already running' );
		return;
	}

	httpProxyServers = await listenLocalOnly(
		() => http.createServer( ( req, res ) => handleProxyRequest( req, res, false ) ),
		80
	);
	isHttpProxyRunning = true;
	console.log( '[Proxy] HTTP server started on port 80' );
}

/**
 * Start HTTPS proxy server on port 443
 */
async function startHttpsProxy(): Promise< void > {
	if ( isHttpsProxyRunning ) {
		console.log( '[Proxy] HTTPS proxy already running' );
		return;
	}

	const defaultOptions: https.ServerOptions = {
		SNICallback: async ( servername, cb ) => {
			try {
				const site = await getSiteByHost( servername );
				if ( ! site || ! site.customDomain || ! site.enableHttps ) {
					console.error( `[Proxy] SNI: Invalid hostname: ${ servername }` );
					cb( new Error( `Invalid hostname: ${ servername }` ) );
					return;
				}

				const { cert, key } = await generateSiteCertificate( site.customDomain );

				const ctx = createSecureContext( {
					key,
					cert,
					minVersion: 'TLSv1.2',
				} );

				cb( null, ctx );
			} catch ( error ) {
				console.error( `[Proxy] SNI callback error for ${ servername }:`, error );
				cb( error as Error );
			}
		},
	};

	httpsProxyServers = await listenLocalOnly(
		() =>
			https.createServer( defaultOptions, ( req, res ) => handleProxyRequest( req, res, true ) ),
		443
	);
	isHttpsProxyRunning = true;
	console.log( '[Proxy] HTTPS server started on port 443' );
}

/**
 * Stop the proxy servers gracefully
 */
async function stopProxyServers(): Promise< void > {
	console.log( '[Proxy] Stopping proxy servers…' );

	await Promise.all( [ ...httpProxyServers, ...httpsProxyServers ].map( closeServer ) );
	httpProxyServers = [];
	httpsProxyServers = [];
	isHttpProxyRunning = false;
	isHttpsProxyRunning = false;
	console.log( '[Proxy] All servers stopped' );
}

/**
 * Start the proxy servers
 * This is called by the `studio proxy start` command
 */
export async function startProxyServers(): Promise< void > {
	console.log( '[Proxy] Starting WordPress Studio Proxy Server…' );

	const shutdown = async ( signal: string ) => {
		console.log( `[Proxy] Received ${ signal }, shutting down gracefully...` );
		await stopProxyServers();
		process.exit( 0 );
	};

	process.on( 'SIGTERM', () => shutdown( 'SIGTERM' ) );
	process.on( 'SIGINT', () => shutdown( 'SIGINT' ) );

	try {
		await startHttpProxy();
		await startHttpsProxy();

		console.log( '[Proxy] Proxy servers started successfully' );
		console.log( '[Proxy] Ready to handle custom domain requests' );

		// Keep the process running
		// The process manager daemon will manage this process and keep it alive
		process.stdin.resume();
	} catch ( error ) {
		console.error( '[Proxy] Failed to start proxy servers:', error );
		throw error;
	}
}
