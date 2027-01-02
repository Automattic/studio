import { mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindTool } from '@studio/agent/core/tools/define-tool';
import { createWpcomRequestTool } from '@studio/agent/core/tools/wpcom-request';
import { createFakeHost } from './fake-host';
import type { StudioAgentHost } from '@studio/agent/core/host';

describe( 'wpcom_request', () => {
	let payloadsDir: string;
	let host: StudioAgentHost;
	let wpcomRequest: ReturnType<
		typeof bindTool< ReturnType< typeof createWpcomRequestTool >[ 'parameters' ][ 'properties' ] >
	>;

	beforeEach( async () => {
		payloadsDir = await mkdtemp( path.join( os.tmpdir(), 'studio-wpcom-request-' ) );
		const fakeHost = createFakeHost();
		host = { ...fakeHost, wpcom: { ...fakeHost.wpcom, payloadsDirectory: payloadsDir } };
		vi.mocked( host.wpcom.request ).mockResolvedValue( { ok: true } );
		wpcomRequest = bindTool( createWpcomRequestTool( payloadsDir ), host );
	} );

	afterEach( async () => {
		await rm( payloadsDir, { recursive: true, force: true } );
	} );

	it( 'uses staged files, by relative or absolute path, for string fields and full JSON request bodies', async () => {
		await writeFile( path.join( payloadsDir, 'home.html' ), '<!-- wp:paragraph --><p>Hello</p>' );
		const bodyPath = path.join( payloadsDir, 'global-styles.json' );
		const globalStylesBody = {
			styles: {
				color: {
					background: '#111111',
				},
			},
		};
		await writeFile( bodyPath, JSON.stringify( globalStylesBody ) );

		vi.mocked( host.wpcom.request ).mockImplementation( async ( method ) =>
			method === 'GET'
				? { id: 4, content: { raw: '<!-- wp:paragraph --><p>Old</p>' } }
				: { ok: true, content: { raw: '<!-- wp:paragraph --><p>Hello</p>' } }
		);
		await wpcomRequest.rawHandler( {
			siteId: 123,
			method: 'GET',
			path: '/pages/4',
			query: { context: 'edit' },
		} );

		const result = await wpcomRequest.rawHandler( {
			siteId: 123,
			method: 'POST',
			path: '/pages/4',
			body: { status: 'publish' },
			bodyFiles: { content: 'home.html' },
		} );

		expect( host.wpcom.request ).toHaveBeenCalledWith(
			'POST',
			'/sites/123/pages/4',
			{ apiNamespace: 'wp/v2' },
			{
				status: 'publish',
				content: '<!-- wp:paragraph --><p>Hello</p>',
			}
		);
		expect( result.content[ 0 ] ).toEqual( {
			type: 'text',
			text: '{"ok":true,"content":{"raw":"<!-- wp:paragraph --><p>Hello</p>"}}',
		} );

		vi.mocked( host.wpcom.request ).mockClear();
		await wpcomRequest.rawHandler( {
			siteId: 123,
			method: 'POST',
			path: '/global-styles/7',
			bodyFile: bodyPath,
		} );

		expect( host.wpcom.request ).toHaveBeenCalledWith(
			'POST',
			'/sites/123/global-styles/7',
			{ apiNamespace: 'wp/v2' },
			globalStylesBody
		);
	} );

	it( "keeps the site plan's active features and drops the catalogue of other plans' features", async () => {
		vi.mocked( host.wpcom.request ).mockResolvedValue( {
			ID: 123,
			plan: {
				product_slug: 'free_plan',
				product_name_short: 'Free',
				is_free: true,
				features: {
					active: [ 'free-blog', 'stats-basic' ],
					available: { 'custom-design': [ 'value_bundle', 'business-bundle' ] },
				},
			},
		} );

		const result = await wpcomRequest.rawHandler( {
			siteId: 123,
			method: 'GET',
			path: '/',
			apiNamespace: '',
		} );

		const site = JSON.parse( ( result.content[ 0 ] as { text: string } ).text );
		expect( site.plan.features ).toEqual( { active: [ 'free-blog', 'stats-basic' ] } );
		expect( site.plan.product_slug ).toBe( 'free_plan' );
	} );

	it( 'checks the actual site on absolute paths and refuses changed content', async () => {
		const request = vi.mocked( host.wpcom.request );
		request
			.mockResolvedValueOnce( { content: { raw: 'first' } } )
			.mockResolvedValue( { content: { raw: 'edited' } } );
		await wpcomRequest.rawHandler( { siteId: 123, method: 'GET', path: 'pages/4?context=edit' } );
		const update = {
			siteId: 987,
			method: 'PUT' as const,
			path: '!/sites/123/pages/4/?context=edit',
			body: { content: 'old' },
		};
		await expect( wpcomRequest.rawHandler( update ) ).rejects.toThrow( /changed since/ );
		const other = bindTool( createWpcomRequestTool( payloadsDir ), host );
		await expect( other.rawHandler( update ) ).rejects.toThrow( /must be read/ );
		expect( request.mock.calls.map( ( [ method ] ) => method ) ).toEqual( [ 'GET', 'GET', 'GET' ] );
		expect( request ).toHaveBeenLastCalledWith(
			'GET',
			'/sites/123/pages/4',
			{ apiNamespace: 'wp/v2', context: 'edit' },
			undefined
		);
	} );
	it( 'refuses to overwrite page content that was not read from the live site first', async () => {
		vi.mocked( host.wpcom.request ).mockResolvedValue( {
			id: 4,
			content: { raw: '<!-- wp:image --><img src="https://example.com/user-real-photo.jpg"/>' },
		} );

		await expect(
			wpcomRequest.rawHandler( {
				siteId: 123,
				method: 'POST',
				path: '/pages/4',
				body: {
					content: '<!-- wp:image --><img src="https://example.com/placeholder-image.jpg"/>',
				},
			} )
		).rejects.toThrow( /must be read before it is overwritten/ );

		expect( host.wpcom.request ).toHaveBeenCalledWith(
			'GET',
			'/sites/123/pages/4',
			{ apiNamespace: 'wp/v2', context: 'edit' },
			undefined
		);
		expect( host.wpcom.request ).not.toHaveBeenCalledWith(
			'POST',
			'/sites/123/pages/4',
			expect.anything(),
			expect.anything()
		);
	} );
} );
