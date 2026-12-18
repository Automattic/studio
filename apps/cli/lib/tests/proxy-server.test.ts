import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import nock from 'nock';
import { vi } from 'vitest';
import { listenLocalOnly } from 'cli/lib/proxy-server';

const { readConfig } = vi.hoisted( () => ( { readConfig: vi.fn() } ) );
vi.mock( '@studio/common/lib/config/store', () => ( { readConfig } ) );
vi.mock( 'cli/lib/certificate-manager' );

const networkAddress = Object.values( os.networkInterfaces() )
	.flat()
	.find( ( info ) => info && info.family === 'IPv4' && ! info.internal )?.address;

function get( host: string, port: number ): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		http
			.get( { host, port, path: '/' }, ( res ) => {
				let body = '';
				res.on( 'data', ( chunk ) => ( body += chunk ) );
				res.on( 'end', () => resolve( body ) );
			} )
			.on( 'error', reject );
	} );
}

describe( 'listenLocalOnly', () => {
	let servers: http.Server[] = [];
	const handler = vi.fn( ( _req: http.IncomingMessage, res: http.ServerResponse ) =>
		res.end( 'ok' )
	);

	beforeEach( async () => {
		nock.enableNetConnect();
		handler.mockClear();
		servers = await listenLocalOnly( () => http.createServer( handler ), 0 );
	} );

	afterEach( async () => {
		await Promise.all(
			servers.map( ( server ) => new Promise( ( resolve ) => server.close( resolve ) ) )
		);
		nock.disableNetConnect();
	} );

	const port = () => ( servers[ 0 ].address() as AddressInfo ).port;

	it( 'answers connections from this computer', async () => {
		await expect( get( '127.0.0.1', port() ) ).resolves.toBe( 'ok' );
	} );

	it.skipIf( ! networkAddress )(
		'never hands a connection from another address to the server',
		async () => {
			await expect( get( networkAddress!, port() ) ).rejects.toThrow();
			expect( handler ).not.toHaveBeenCalled();
		}
	);
} );

describe( 'startProxyServers', () => {
	let listeningPorts: number[];

	beforeEach( () => {
		// The proxy keeps its servers in module state, so each test loads it anew.
		vi.resetModules();
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( process.stdin, 'resume' ).mockImplementation( () => process.stdin );
		vi.spyOn( process, 'on' ).mockImplementation( () => process );

		listeningPorts = [];
		vi.spyOn( net.Server.prototype, 'listen' ).mockImplementation( function (
			this: net.Server,
			...args: unknown[]
		) {
			const port = args[ 0 ] as number;
			const onListening = args.at( -1 ) as () => void;
			listeningPorts.push( port );
			queueMicrotask( onListening );
			return this;
		} );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( 'should leave port 443 free when no site uses HTTPS', async () => {
		readConfig.mockResolvedValue( {
			version: 1,
			sites: [ { customDomain: 'site.local' }, { enableHttps: true } ],
		} );
		const { startProxyServers } = await import( 'cli/lib/proxy-server' );

		await startProxyServers();

		expect( [ ...new Set( listeningPorts ) ] ).toEqual( [ 80 ] );
	} );

	it( 'should take port 443 when a site with a custom domain uses HTTPS', async () => {
		readConfig.mockResolvedValue( {
			version: 1,
			sites: [ { customDomain: 'site.local', enableHttps: true } ],
		} );
		const { startProxyServers } = await import( 'cli/lib/proxy-server' );

		await startProxyServers();

		expect( [ ...new Set( listeningPorts ) ] ).toEqual( [ 80, 443 ] );
	} );
} );
