import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

let server: LocalServer;

beforeAll( async () => {
	server = await startLocalServer( {
		cliBinary: path.join( os.tmpdir(), 'studio-test-cli.mjs' ),
		sessionsRoot: path.join( os.tmpdir(), 'studio-test-sessions' ),
		sitesRoot: path.join( os.tmpdir(), 'studio-test-sites' ),
		port: 0,
	} );
} );

afterAll( () => server.close() );

function healthFrom( origin: string ): Promise< http.IncomingMessage > {
	return new Promise( ( resolve, reject ) => {
		http
			.get(
				{
					host: '127.0.0.1',
					port: server.port,
					path: '/api/health',
					headers: { host: `localhost:${ server.port }`, origin },
				},
				( response ) => {
					response.resume();
					resolve( response );
				}
			)
			.on( 'error', reject );
	} );
}

it( 'answers a `studio ui` origin and refuses any other', async () => {
	const dev = await healthFrom( 'http://localhost:5400' );
	expect( dev.headers[ 'access-control-allow-origin' ] ).toBe( 'http://localhost:5400' );
	expect( dev.headers[ 'access-control-allow-credentials' ] ).toBeUndefined();

	expect( ( await healthFrom( 'null' ) ).statusCode ).toBe( 403 );
	expect( ( await healthFrom( 'https://evil.test' ) ).statusCode ).toBe( 403 );
} );

it( 'allows the assigned loopback port when starting on port zero', async () => {
	for ( const origin of [ server.url, `http://127.0.0.1:${ server.port }` ] ) {
		const response = await healthFrom( origin );
		expect( response.statusCode ).toBe( 200 );
		expect( response.headers[ 'access-control-allow-origin' ] ).toBe( origin );
	}

	expect( ( await healthFrom( 'http://localhost:0' ) ).statusCode ).toBe( 403 );
	expect( ( await healthFrom( 'http://127.0.0.1:0' ) ).statusCode ).toBe( 403 );
} );
