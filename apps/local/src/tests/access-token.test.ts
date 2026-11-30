import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

const accessToken = 'test-access-token';
let server: LocalServer;

beforeAll( async () => {
	server = await startLocalServer( {
		cliBinary: path.join( os.tmpdir(), 'studio-test-cli.mjs' ),
		sessionsRoot: path.join( os.tmpdir(), 'studio-test-sessions' ),
		sitesRoot: path.join( os.tmpdir(), 'studio-test-sites' ),
		port: 0,
		accessToken,
	} );
} );

afterAll( () => server.close() );

it( 'refuses API calls without the access token', async () => {
	expect( ( await fetch( `${ server.url }/api/sites` ) ).status ).toBe( 401 );
	expect(
		(
			await fetch( `${ server.url }/api/uploads?name=site.tar.gz`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/octet-stream' },
				body: 'x',
			} )
		).status
	).toBe( 401 );
	expect(
		(
			await fetch( `${ server.url }/api/sites/site-1/import`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify( { path: '/tmp/site.tar.gz' } ),
			} )
		).status
	).toBe( 401 );
	expect(
		(
			await fetch( `${ server.url }/api/health`, {
				headers: { Authorization: 'Bearer wrong', Cookie: `studio_ui_${ server.port }=wrong` },
			} )
		).status
	).toBe( 401 );
} );

it( 'accepts the token as a bearer token', async () => {
	const response = await fetch( `${ server.url }/api/health`, {
		headers: { Authorization: `Bearer ${ accessToken }` },
	} );
	expect( response.status ).toBe( 200 );
} );

it( 'swaps the token in the sign-in link for a cookie the API accepts', async () => {
	const signIn = await fetch( `${ server.url }/?token=${ accessToken }&settings=ai`, {
		redirect: 'manual',
	} );
	expect( signIn.status ).toBe( 302 );
	expect( signIn.headers.get( 'location' ) ).toBe( '/?settings=ai' );
	const cookie = signIn.headers.get( 'set-cookie' ) ?? '';
	expect( cookie ).toContain( 'HttpOnly' );
	expect( cookie ).toContain( 'SameSite=Strict' );

	const response = await fetch( `${ server.url }/api/health`, {
		headers: { Cookie: cookie.split( ';' )[ 0 ] },
	} );
	expect( response.status ).toBe( 200 );
} );

it( 'redirects only within the server', async () => {
	// Sent as is: `fetch` would resolve the dot segments first.
	const location = await new Promise< string | undefined >( ( resolve, reject ) => {
		http
			.get(
				{
					host: '127.0.0.1',
					port: server.port,
					path: `/a/..//evil.example/?token=${ accessToken }`,
					headers: { host: `localhost:${ server.port }` },
				},
				( response ) => {
					response.resume();
					resolve( response.headers.location );
				}
			)
			.on( 'error', reject );
	} );
	expect( location ).toBe( '/evil.example/' );
} );

it( 'sets no cookie for a wrong token', async () => {
	const signIn = await fetch( `${ server.url }/?token=wrong`, { redirect: 'manual' } );
	expect( signIn.status ).toBe( 302 );
	expect( signIn.headers.get( 'set-cookie' ) ).toBeNull();
} );
