import { vi } from 'vitest';
import { openSharedPage } from '@studio/agent/node/browser-utils';
import { openPage } from '@studio/agent/node/pages';

vi.mock( '@studio/agent/node/browser-utils', () => ( { openSharedPage: vi.fn() } ) );

// A page whose site answers `/wp-admin/` with its login form until it is signed in.
function fakeSite() {
	let current = 'about:blank';
	const page = {
		goto: vi.fn( async ( address: string ) => {
			const { origin, pathname } = new URL( address );
			current =
				pathname === '/wp-admin/' ? `${ origin }/wp-login.php?redirect_to=%2Fwp-admin%2F` : address;
			return { status: () => 200 };
		} ),
		url: () => current,
		waitForLoadState: vi.fn( async () => undefined ),
		frames: () => [],
		close: vi.fn( async () => undefined ),
		on: vi.fn(),
		evaluate: vi.fn( async () => undefined ),
	};
	vi.mocked( openSharedPage ).mockResolvedValue( page as never );
	return page;
}

describe( 'openPage sign-in', () => {
	it( 'signs into a Studio site when a page sends it to the login form', async () => {
		const page = fakeSite();

		await openPage( { url: 'http://localhost:8888/wp-admin/' }, { siteCertificate: true } );

		expect( page.goto ).toHaveBeenLastCalledWith(
			'http://localhost:8888/studio-auto-login?redirect_to=%2Fwp-admin%2F',
			expect.anything()
		);
	} );

	it( 'stays signed out on pages that need no login', async () => {
		const page = fakeSite();

		await openPage( { url: 'http://localhost:8888/about/' }, { siteCertificate: true } );

		expect( page.goto ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'leaves the login form of a site outside Studio alone', async () => {
		const page = fakeSite();

		await openPage( { url: 'https://example.com/wp-admin/' } ).catch( () => {} );

		expect( page.goto ).toHaveBeenCalledTimes( 1 );
	} );
} );
