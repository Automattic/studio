import http from 'node:http';
import { ADMIN_API_SECRET_HEADER, getAdminApiSecret } from '@studio/common/lib/admin-api-secret';
import { DEFAULT_ADMIN_PASSWORD, encodePassword } from '@studio/common/lib/passwords';
import {
	getSetAdminCredentialsRequestBody,
	requestSetAdminCredentials,
	shouldSetAdminCredentials,
} from 'cli/lib/admin-credentials';
import type { AddressInfo } from 'node:net';

describe( 'admin credentials', () => {
	it( 'does not run when there are no admin credential overrides', () => {
		expect( shouldSetAdminCredentials( {} ) ).toBe( false );
	} );

	it( 'builds the existing admin API action body with decoded credentials', () => {
		const config = {
			adminUsername: 'site-owner',
			adminPassword: encodePassword( 'secret' ),
			adminEmail: 'owner@example.com',
		};

		expect( shouldSetAdminCredentials( config ) ).toBe( true );
		expect( getSetAdminCredentialsRequestBody( config ) ).toEqual( {
			action: 'set_admin_password',
			username: 'site-owner',
			password: 'secret',
			email: 'owner@example.com',
		} );
	} );

	it( 'falls back to the default password when the site has none stored', () => {
		// A site configured with only a username must still send a password: creating the
		// user fails without one, which previously left the site unable to start.
		expect( getSetAdminCredentialsRequestBody( { adminUsername: 'admine' } ) ).toEqual( {
			action: 'set_admin_password',
			username: 'admine',
			password: DEFAULT_ADMIN_PASSWORD,
		} );
	} );

	describe( 'requestSetAdminCredentials', () => {
		const fetchMock = vi.fn();

		beforeEach( () => {
			fetchMock.mockReset();
			vi.stubGlobal( 'fetch', fetchMock );
		} );

		afterEach( () => {
			vi.unstubAllGlobals();
		} );

		it( 'skips the request when there are no admin credential overrides', async () => {
			await requestSetAdminCredentials( { port: 8881 } );

			expect( fetchMock ).not.toHaveBeenCalled();
		} );

		it( "posts the credentials to the running site's admin API", async () => {
			fetchMock.mockResolvedValue( new Response( '{}' ) );
			const signal = new AbortController().signal;

			await requestSetAdminCredentials(
				{ port: 8881, adminUsername: 'site-owner', adminPassword: encodePassword( 'secret' ) },
				signal
			);

			expect( fetchMock ).toHaveBeenCalledWith(
				new URL( 'http://localhost:8881/?studio-admin-api' ),
				{
					method: 'POST',
					headers: { [ ADMIN_API_SECRET_HEADER ]: await getAdminApiSecret() },
					body: expect.any( URLSearchParams ),
					redirect: 'manual',
					signal,
				}
			);
			expect( fetchMock.mock.calls[ 0 ][ 1 ].body.toString() ).toBe(
				'action=set_admin_password&password=secret&username=site-owner'
			);
		} );

		it( 'throws the admin API error message when the request fails', async () => {
			fetchMock.mockResolvedValue(
				new Response( JSON.stringify( { error: 'Invalid username' } ), { status: 400 } )
			);

			await expect(
				requestSetAdminCredentials( { port: 8881, adminUsername: 'bad name' } )
			).rejects.toThrow( 'Invalid username' );
		} );
	} );

	describe( 'requestSetAdminCredentials against a server', () => {
		const servers: http.Server[] = [];

		async function listen( handler: http.RequestListener ): Promise< number > {
			const server = http.createServer( handler );
			servers.push( server );
			await new Promise< void >( ( resolve ) => server.listen( 0, 'localhost', resolve ) );
			return ( server.address() as AddressInfo ).port;
		}

		afterEach( async () => {
			await Promise.all(
				servers.splice( 0 ).map( ( server ) => {
					server.closeAllConnections();
					return new Promise( ( resolve ) => server.close( resolve ) );
				} )
			);
		} );

		it( 'explains a redirecting site and sends nothing to the redirect target', async () => {
			const targetRequests: string[] = [];
			const targetPort = await listen( ( req, res ) => {
				targetRequests.push( req.url ?? '' );
				res.end( '{}' );
			} );
			const port = await listen( ( req, res ) => {
				req.resume();
				res.writeHead( 307, { Location: `http://localhost:${ targetPort }${ req.url }` } ).end();
			} );

			await expect(
				requestSetAdminCredentials( { port, adminUsername: 'admin' } )
			).rejects.toThrow( 'The site redirected the request' );
			expect( targetRequests ).toEqual( [] );
		} );

		it( 'names the reason when the connection fails', async () => {
			const port = await listen( ( req ) => req.socket.resetAndDestroy() );

			await expect(
				requestSetAdminCredentials( { port, adminUsername: 'admin' } )
			).rejects.toThrow( 'fetch failed (ECONNRESET)' );
		} );
	} );
} );
