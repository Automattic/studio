import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { updateConfig } from '@studio/common/lib/config/store';
import nock from 'nock';
import { getSiteByHost, listenLocalOnly } from 'cli/lib/proxy-server';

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

it( 'routes equivalent domains to the first match until the site list changes', async () => {
	const directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-proxy-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	try {
		const site = {
			id: 'one',
			name: 'Books',
			path: path.join( directory, 'books' ),
			port: 8881,
			phpVersion: DEFAULT_PHP_VERSION,
			customDomain: 'bücher.local',
		};
		await updateConfig( ( config ) => {
			config.sites = [
				site,
				{ ...site, id: 'two', customDomain: 'xn--bcher-kva.local', port: 8882 },
			];
		} );
		expect( ( await getSiteByHost( 'XN--BCHER-KVA.local' ) )?.id ).toBe( 'one' );
		expect( ( await getSiteByHost( 'bücher.local' ) )?.id ).toBe( 'one' );
		expect( await getSiteByHost( 'new.local' ) ).toBeNull();

		await updateConfig( ( { sites } ) => {
			sites[ 0 ].customDomain = 'new.local';
		} );
		expect( ( await getSiteByHost( 'BÜCHER.local' ) )?.id ).toBe( 'two' );
		expect( ( await getSiteByHost( 'new.local' ) )?.id ).toBe( 'one' );
	} finally {
		vi.unstubAllEnvs();
		await fs.rm( directory, { recursive: true, force: true } );
	}
} );
