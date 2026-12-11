import { vi } from 'vitest';
import { getSharedBrowser, launchChromiumWithInstall } from '@studio/agent/node/browser-utils';
import { isStudioSiteUrl } from '@studio/agent/node/page-urls';
import { fetchText, openPage } from '@studio/agent/node/pages';
import { createFakeHost } from './fake-host';

vi.mock( '@studio/agent/node/browser-utils', () => {
	const getSharedBrowser = vi.fn();
	return {
		getSharedBrowser,
		launchChromiumWithInstall: vi.fn(),
		// As the real one: a new page on the shared browser.
		openSharedPage: async ( options?: object ) => ( await getSharedBrowser() ).newPage( options ),
	};
} );

// The fake host has one site, at http://localhost:8888.
const host = createFakeHost();

function fakePage() {
	return {
		route: vi.fn(),
		goto: vi.fn( async () => null ),
		url: () => 'about:blank',
		waitForLoadState: vi.fn( async () => undefined ),
		frames: () => [],
		close: vi.fn( async () => undefined ),
		on: vi.fn(),
		exposeFunction: vi.fn( async () => undefined ),
		evaluate: vi.fn( async () => undefined ),
	};
}

describe( 'browser certificate checks', () => {
	beforeEach( () => {
		vi.mocked( getSharedBrowser ).mockReset();
		vi.mocked( launchChromiumWithInstall ).mockReset();
	} );

	it( 'checks certificates on web pages and fetches', async () => {
		const newPage = vi.fn( async () => fakePage() );
		const newContext = vi.fn( async () => ( {
			request: { get: async () => ( { status: () => 200, text: async () => '' } ) },
			close: async () => undefined,
		} ) );
		vi.mocked( getSharedBrowser ).mockResolvedValue( { newPage, newContext } as never );

		await openPage( { url: 'https://example.com/' } );
		await fetchText( 'https://example.com/robots.txt' );

		expect( newPage ).toHaveBeenCalledWith(
			expect.objectContaining( { ignoreHTTPSErrors: false } )
		);
		expect( newContext ).toHaveBeenCalledWith( { ignoreHTTPSErrors: false } );
	} );

	it( "accepts a Studio site's own certificate when asked", async () => {
		const newPage = vi.fn( async () => fakePage() );
		vi.mocked( getSharedBrowser ).mockResolvedValue( { newPage } as never );

		await openPage( { url: 'https://mysite.local/' }, { siteCertificate: true } );

		expect( newPage ).toHaveBeenCalledWith(
			expect.objectContaining( { ignoreHTTPSErrors: true } )
		);
	} );

	it.each( [
		[ 'http://localhost:8888/about', true ],
		[ 'http://127.0.0.1:8888/', true ],
		[ 'https://example.com/', false ],
		[ 'https://localhost:8888/', false ],
		[ 'not a url', false ],
	] )( 'knows whether %s is a Studio site', async ( url, expected ) => {
		await expect( isStudioSiteUrl( url, host ) ).resolves.toBe( expected );
	} );
} );
