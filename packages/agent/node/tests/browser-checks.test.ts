import { vi } from 'vitest';
import { getSharedBrowser } from '@studio/agent/node/browser-utils';
import { openPage, pageBrowserCheck, pageStatus } from '@studio/agent/node/pages';

vi.mock( '@studio/agent/node/browser-utils', () => ( {
	getSharedBrowser: vi.fn(),
} ) );

const CHECK = 'Just a moment...\nChecking your browser before accessing example.com';

// A page that shows `texts` in turn, one per read of its title and text, then keeps the last.
function fakePage( texts: string[], { status = 200, reloadStatus = 200 } = {} ) {
	let responseListener: ( ( response: unknown ) => void ) | undefined;
	const mainFrame = {};
	const page = {
		route: vi.fn(),
		goto: vi.fn( async () => ( { status: () => status } ) ),
		waitForLoadState: vi.fn( async () => undefined ),
		waitForTimeout: vi.fn( async () => undefined ),
		frames: () => [],
		mainFrame: () => mainFrame,
		close: vi.fn( async () => undefined ),
		on: ( _event: string, listener: ( response: unknown ) => void ) => {
			responseListener = listener;
		},
		off: vi.fn(),
		evaluate: vi.fn( async () => {
			const text = texts.length > 1 ? texts.shift()! : texts[ 0 ];
			if ( text !== CHECK ) {
				responseListener?.( {
					request: () => ( { isNavigationRequest: () => true } ),
					frame: () => mainFrame,
					status: () => reloadStatus,
				} );
			}
			return text;
		} ),
	};
	vi.mocked( getSharedBrowser ).mockResolvedValue( { newPage: async () => page } as never );
	return page;
}

describe( 'browser checks', () => {
	it( 'waits for a browser check to reload into the page', async () => {
		const fake = fakePage( [ CHECK, CHECK, 'Welcome\nOur latest posts' ], { status: 503 } );

		const page = await openPage( { url: 'https://example.com/' } );

		expect( pageBrowserCheck( page ) ).toBeUndefined();
		expect( pageStatus( page ) ).toBe( 200 );
		expect( fake.waitForTimeout ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'reports a browser check that does not clear', async () => {
		fakePage( [ CHECK ], { status: 503 } );

		const page = await openPage( { url: 'https://example.com/' } );

		expect( pageBrowserCheck( page ) ).toBe( 'Just a moment...' );
		expect( pageStatus( page ) ).toBe( 503 );
	} );

	it( 'does not look for a browser check on Studio sites', async () => {
		const fake = fakePage( [ CHECK ] );

		const page = await openPage( { url: 'http://localhost:8888/' }, { siteCertificate: true } );

		expect( pageBrowserCheck( page ) ).toBeUndefined();
		expect( fake.evaluate ).not.toHaveBeenCalled();
	} );
} );
