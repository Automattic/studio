import { ADMIN_API_SECRET_HEADER, getAdminApiSecret } from '@studio/common/lib/admin-api-secret';
import { DEFAULT_ADMIN_PASSWORD, encodePassword } from '@studio/common/lib/passwords';
import {
	getSetAdminCredentialsRequestBody,
	requestSetAdminCredentials,
	shouldSetAdminCredentials,
} from 'cli/lib/admin-credentials';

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
			expect( fetchMock ).toHaveBeenCalledTimes( 1 );
		} );

		describe( 'network errors', () => {
			const config = { port: 8881, adminUsername: 'site-owner' };

			function fetchFailed( cause?: unknown ) {
				return Object.assign( new TypeError( 'fetch failed' ), { cause } );
			}

			function errnoError( code: string, message: string ) {
				return Object.assign( new Error( message ), { code } );
			}

			// The request reads the admin API secret from disk, so keep real I/O callbacks
			// running and fast-forward only the retry delays until the request settles.
			async function settle( promise: Promise< unknown > ) {
				let settled = false;
				promise.then(
					() => ( settled = true ),
					() => ( settled = true )
				);
				for ( let i = 0; i < 100 && ! settled; i++ ) {
					await new Promise( ( resolve ) => setImmediate( resolve ) );
					await vi.advanceTimersByTimeAsync( 250 );
				}
			}

			beforeEach( () => {
				vi.useFakeTimers( { toFake: [ 'setTimeout', 'clearTimeout' ] } );
			} );

			afterEach( () => {
				vi.useRealTimers();
			} );

			it( 'retries after a network error', async () => {
				fetchMock
					.mockRejectedValueOnce( fetchFailed() )
					.mockResolvedValueOnce( new Response( '{}', { status: 200 } ) );

				const result = requestSetAdminCredentials( config );
				await settle( result );

				await expect( result ).resolves.toBeUndefined();
				expect( fetchMock ).toHaveBeenCalledTimes( 2 );
			} );

			it( 'gives up after three attempts and reports the cause', async () => {
				const error = fetchFailed( errnoError( 'ECONNRESET', 'read ECONNRESET' ) );
				fetchMock.mockRejectedValue( error );

				const result = requestSetAdminCredentials( config );
				const assertion = expect( result ).rejects.toMatchObject( {
					message: 'fetch failed (ECONNRESET: read ECONNRESET)',
					cause: error,
				} );
				await settle( result );
				await assertion;
				expect( fetchMock ).toHaveBeenCalledTimes( 3 );
			} );

			it( 'lists the codes of an aggregate cause', async () => {
				const aggregate = Object.assign( new Error( '' ), {
					errors: [
						errnoError( 'ECONNREFUSED', 'connect ECONNREFUSED ::1:8881' ),
						errnoError( 'ETIMEDOUT', 'connect ETIMEDOUT 127.0.0.1:8881' ),
					],
				} );
				fetchMock.mockRejectedValue( fetchFailed( aggregate ) );

				const result = requestSetAdminCredentials( config );
				const assertion = expect( result ).rejects.toThrow(
					'fetch failed (ECONNREFUSED, ETIMEDOUT)'
				);
				await settle( result );
				await assertion;
			} );

			it( 'does not retry once the signal is aborted', async () => {
				const controller = new AbortController();
				const error = fetchFailed();
				fetchMock.mockImplementation( async () => {
					controller.abort();
					throw error;
				} );

				await expect( requestSetAdminCredentials( config, controller.signal ) ).rejects.toBe(
					error
				);
				expect( fetchMock ).toHaveBeenCalledTimes( 1 );
			} );

			it( 'stops waiting to retry when the signal aborts', async () => {
				const controller = new AbortController();
				fetchMock.mockRejectedValue( fetchFailed() );

				const result = requestSetAdminCredentials( config, controller.signal );
				const assertion = expect( result ).rejects.toBeDefined();
				await vi.advanceTimersByTimeAsync( 100 );
				controller.abort();
				await assertion;
				expect( fetchMock ).toHaveBeenCalledTimes( 1 );
			} );
		} );
	} );
} );
