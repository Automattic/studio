import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import nock from 'nock';
import { listenLocalOnly } from 'cli/lib/proxy-server';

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
