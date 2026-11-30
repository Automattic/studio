import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

let server: LocalServer;
let uiDist: string;

beforeAll( async () => {
	uiDist = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-test-ui-' ) );
	fs.writeFileSync(
		path.join( uiDist, 'index.local.html' ),
		'<!doctype html><title>Studio</title>'
	);
	server = await startLocalServer( {
		uiDist,
		cliBinary: path.join( os.tmpdir(), 'studio-test-cli.mjs' ),
		sessionsRoot: path.join( os.tmpdir(), 'studio-test-sessions' ),
		sitesRoot: path.join( os.tmpdir(), 'studio-test-sites' ),
		port: 0,
	} );
} );

afterAll( async () => {
	await server.close();
	fs.rmSync( uiDist, { recursive: true, force: true } );
} );

function headersFor( requestPath: string ): Promise< http.IncomingHttpHeaders > {
	return new Promise( ( resolve, reject ) => {
		http
			.get(
				{
					host: '127.0.0.1',
					port: server.port,
					path: requestPath,
					headers: { host: `localhost:${ server.port }`, accept: 'text/html' },
				},
				( response ) => {
					response.resume();
					resolve( response.headers );
				}
			)
			.on( 'error', reject );
	} );
}

it.each( [ '/', '/?settings=ai', '/sessions/abc', '/auth/callback', '/api/health' ] )(
	'lets only Studio itself frame %s',
	async ( requestPath ) => {
		const headers = await headersFor( requestPath );
		expect( headers[ 'content-security-policy' ] ).toBe( "frame-ancestors 'self'" );
		expect( headers[ 'x-frame-options' ] ).toBe( 'SAMEORIGIN' );
	}
);
