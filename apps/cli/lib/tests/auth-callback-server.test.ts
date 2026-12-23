import http from 'node:http';
import nock from 'nock';
import { startAuthCallbackServer } from 'cli/lib/auth-callback-server';

function request( port: string, path: string, method: string, host: string, body?: string ) {
	return new Promise< { status: number; text: string } >( ( resolve, reject ) => {
		const req = http.request(
			{ host: '127.0.0.1', port, path, method, headers: { Host: host } },
			( response ) => {
				let text = '';
				response.setEncoding( 'utf8' );
				response.on( 'data', ( chunk ) => ( text += chunk ) );
				response.on( 'end', () => resolve( { status: response.statusCode ?? 0, text } ) );
			}
		);
		req.on( 'error', reject );
		req.end( body );
	} );
}

describe( 'startAuthCallbackServer', () => {
	beforeAll( () => nock.enableNetConnect( /^127\.0\.0\.1:/ ) );

	it( 'serves the page that hands the token back', async () => {
		const server = await startAuthCallbackServer( 'state', async ( token ) => token, 0 );
		try {
			const { port } = new URL( server.redirectUri );
			const page = await request( port, '/auth/callback', 'GET', `localhost:${ port }` );
			expect( page.status ).toBe( 200 );
			expect( page.text ).toContain( 'access_token' );
		} finally {
			server.close();
		}
	} );

	it( 'refuses requests for another host name', async () => {
		const server = await startAuthCallbackServer( 'state', async ( token ) => token, 0 );
		try {
			const { port } = new URL( server.redirectUri );
			const page = await request( port, '/auth/callback', 'GET', `evil.example:${ port }` );
			expect( page.status ).toBe( 403 );
			const post = await request(
				port,
				'/api/auth/login',
				'POST',
				`evil.example:${ port }`,
				JSON.stringify( { auth_attempt_id: 'state', token: 'token' } )
			);
			expect( post.status ).toBe( 403 );
		} finally {
			server.close();
		}
	} );

	it( 'takes the first token for its state only', async () => {
		const server = await startAuthCallbackServer( 'state', async ( token ) => token, 0 );
		try {
			const { port } = new URL( server.redirectUri );
			const post = ( fields: object ) =>
				request( port, '/api/auth/login', 'POST', `localhost:${ port }`, JSON.stringify( fields ) );
			expect( ( await post( { auth_attempt_id: 'other', token: 'a' } ) ).status ).toBe( 400 );
			expect( ( await post( { auth_attempt_id: 'state', token: 'b' } ) ).status ).toBe( 204 );
			expect( ( await post( { auth_attempt_id: 'state', token: 'c' } ) ).status ).toBe( 400 );
			await expect( server.result ).resolves.toBe( 'b' );
		} finally {
			server.close();
		}
	} );
} );
