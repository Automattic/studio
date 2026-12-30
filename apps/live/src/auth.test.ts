import { afterEach, expect, it, vi } from 'vitest';
import { hasLiveSession, startSignIn } from './auth';

afterEach( () => vi.unstubAllGlobals() );

it.each( [
	[ 200, '42', true ],
	[ 200, '43', false ],
	[ 401, null, false ],
	[ 503, null, false ],
] as const )(
	'checks the service session (%i, user %s) before trusting browser sign-in',
	async ( status, id, expected ) => {
		vi.stubGlobal( 'localStorage', {
			getItem: () =>
				JSON.stringify( { token: 'test', user: { id: 42 }, expiresAt: Date.now() + 60000 } ),
		} );
		const fetch = vi
			.fn()
			.mockResolvedValue(
				Response.json( id ? { user: { id } } : { error: 'Unavailable' }, { status } )
			);
		vi.stubGlobal( 'fetch', fetch );
		expect( await hasLiveSession() ).toBe( expected );
		expect( fetch ).toHaveBeenCalledWith(
			'/auth/session',
			expect.objectContaining( { method: 'GET' } )
		);
	}
);

it( 'returns to the saved draft without sending the prompt to sign-in', () => {
	const assign = vi.fn();
	vi.stubGlobal( 'location', { pathname: '/', search: '?prompt=Build', assign } );
	startSignIn( false, '/?resume=abc' );
	expect( assign ).toHaveBeenCalledExactlyOnceWith( '/auth/sign-in?return=%2F%3Fresume%3Dabc' );
} );
