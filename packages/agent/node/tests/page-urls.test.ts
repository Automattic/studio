import { vi } from 'vitest';
import { getSharedBrowser } from '@studio/agent/node/browser-utils';
import { checkPageUrl, sitePageUrl } from '@studio/agent/core/page-urls';
import { fetchText, openPage } from '@studio/agent/node/pages';
import { bindTool, REMOTE_READ } from '@studio/agent/core/tools/define-tool';
import { createInspectDesignTool } from '@studio/agent/core/tools/inspect-design';
import { openAnnotationBrowserTool } from '@studio/agent/node/tools/open-annotation-browser';
import { createTakeScreenshotTool } from '@studio/agent/core/tools/take-screenshot';
import { createFakeHost } from './fake-host';

vi.mock( '@studio/agent/node/browser-utils', () => ( {
	getSharedBrowser: vi.fn(),
	launchChromiumWithInstall: vi.fn(),
} ) );

// The fake host has one site, at http://localhost:8888.
const host = createFakeHost();

describe( 'browser tool URLs', () => {
	beforeEach( () => {
		vi.mocked( getSharedBrowser ).mockReset();
	} );

	it.each( [
		'file:///etc/hosts',
		'file:///Users/me/.studio/config.json',
		'chrome://settings',
		'data:text/html,<p>hi</p>',
		'http://localhost:8081/api/sites',
		'http://127.0.0.1:9999/',
		'http://[::1]:8081/',
		'http://[::ffff:127.0.0.1]:8081/',
		'http://2130706433:8081/',
		'http://app.localhost/',
		'http://192.168.1.1/',
		'http://10.0.0.5/',
		'http://169.254.169.254/latest/meta-data/',
		'https://user:secret@example.com/',
		'not a url',
	] )( 'refuses %s', async ( url ) => {
		await expect( checkPageUrl( url, host ) ).rejects.toThrow();
	} );

	it.each( [
		'http://localhost:8888/about',
		'http://127.0.0.1:8888/',
		'https://example.com/',
		'https://mysite.wordpress.com/wp-admin/',
	] )( 'allows %s', async ( url ) => {
		await expect( checkPageUrl( url, host ) ).resolves.toBeTypeOf( 'function' );
	} );

	it( 'refuses what a public page loads from this machine, and allows its own resources', async () => {
		const allowUrl = await checkPageUrl( 'https://example.com/', host );
		expect( allowUrl( 'http://127.0.0.1:8081/api/sites' ) ).toBe( false );
		expect( allowUrl( 'file:///etc/hosts' ) ).toBe( false );
		expect( allowUrl( 'https://cdn.example.com/app.js' ) ).toBe( true );
		expect( allowUrl( 'http://localhost:8888/wp-content/style.css' ) ).toBe( true );
		expect( allowUrl( 'data:image/png;base64,AAAA' ) ).toBe( true );
	} );

	it.each( [ '@attacker.example/', '//attacker.example/', '\\\\attacker.example/' ] )(
		'keeps the site page path %s on the site',
		( pagePath ) => {
			expect( new URL( sitePageUrl( 'http://localhost:8888', pagePath ) ).origin ).toBe(
				'http://localhost:8888'
			);
		}
	);

	it( 'opens and fetches only web pages', async () => {
		await expect( openPage( { url: 'file:///etc/hosts' } ) ).rejects.toThrow( 'http and https' );
		await expect( fetchText( 'file:///etc/hosts' ) ).rejects.toThrow( 'http and https' );
		expect( getSharedBrowser ).not.toHaveBeenCalled();
	} );

	it( 'closes a page that ends up somewhere it may not go', async () => {
		const page = {
			route: vi.fn(),
			goto: vi.fn( async () => null ),
			waitForLoadState: vi.fn( async () => undefined ),
			frames: () => [ { url: () => 'http://127.0.0.1:8081/api/sites' } ],
			close: vi.fn( async () => undefined ),
		};
		vi.mocked( getSharedBrowser ).mockResolvedValue( {
			newPage: async () => page,
		} as never );
		const allowUrl = await checkPageUrl( 'https://example.com/', host );

		await expect( openPage( { url: 'https://example.com/' }, { allowUrl } ) ).rejects.toThrow(
			'http://127.0.0.1:8081'
		);
		expect( page.route ).toHaveBeenCalled();
		expect( page.close ).toHaveBeenCalled();
	} );

	it( 'opens a page with a lazy iframe that has not loaded yet', async () => {
		const page = {
			route: vi.fn(),
			goto: vi.fn( async () => null ),
			url: () => 'http://localhost:8888/',
			waitForLoadState: vi.fn( async () => undefined ),
			// Playwright reports an empty URL for a frame that has not loaded.
			frames: () => [ { url: () => 'http://localhost:8888/' }, { url: () => '' } ],
			close: vi.fn( async () => undefined ),
		};
		vi.mocked( getSharedBrowser ).mockResolvedValue( {
			newPage: async () => page,
		} as never );
		const allowUrl = await checkPageUrl( 'http://localhost:8888/', host );

		await expect(
			openPage( { url: 'http://localhost:8888/' }, { allowUrl, siteCertificate: true } )
		).resolves.toBe( page );
	} );

	it( 'keeps inspect_design, take_screenshot and the annotation browser off local files', async () => {
		const inspect = bindTool( createInspectDesignTool( { visionEnabled: true } ), host );
		const screenshot = bindTool( createTakeScreenshotTool( { visionEnabled: true } ), host );
		const annotate = bindTool( openAnnotationBrowserTool, host );

		await expect(
			inspect.rawHandler( { url: 'file:///etc/hosts', selectors: [ 'pre' ] } as never )
		).rejects.toThrow( 'http and https' );
		await expect(
			screenshot.rawHandler( { url: 'http://localhost:8081/' } as never )
		).rejects.toThrow( 'not a Studio site' );
		await expect( annotate.rawHandler( { url: 'file:///etc/hosts' } as never ) ).rejects.toThrow(
			'http and https'
		);
		expect( getSharedBrowser ).not.toHaveBeenCalled();
	} );

	it( 'tells MCP hosts that inspect_design reaches beyond this machine', () => {
		expect( createInspectDesignTool( { visionEnabled: true } ).annotations ).toEqual( REMOTE_READ );
	} );
} );
