import { mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindTool } from '@studio/agent/node/tools/define-tool';
import { createWpcomRequestTool } from '@studio/agent/node/tools/wpcom-request';
import { createFakeHost } from './fake-host';
import type { StudioAgentHost } from '@studio/agent/node/host';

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
		expect( result.content[ 0 ] ).toEqual( { type: 'text', text: '{"ok":true}' } );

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

	it( 'asks before deletions, plugin installs, activations and deactivations, and theme switches on a live site, and not before reads or content edits', async () => {
		vi.mocked( host.wpcom.sites ).mockResolvedValue( [
			{ id: 123, name: 'Live', url: 'https://live.example.com' },
		] );
		host.confirm = vi.fn( async () => 'Decline' );
		await writeFile(
			path.join( payloadsDir, 'activate.json' ),
			JSON.stringify( { active: true } )
		);
		await writeFile( path.join( payloadsDir, 'status.txt' ), 'active' );
		const send = async ( request: Record< string, unknown > ) =>
			(
				( await wpcomRequest.rawHandler( { siteId: 123, ...request } as never ) ).content[ 0 ] as {
					text: string;
				}
			 ).text;

		for ( const [ request, heading ] of [
			[ { method: 'DELETE', path: '/posts/5' }, 'Delete /posts/5 on https://live.example.com' ],
			[
				{ method: 'DELETE', path: '/posts/5', query: { force: true } },
				'Permanently delete /posts/5 on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins/akismet/delete', apiNamespace: '' },
				'Delete /plugins/akismet on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins/woocommerce/install', apiNamespace: '' },
				'Install the plugin “woocommerce” on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins', body: { slug: 'jetpack' } },
				'Install the plugin “jetpack” on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins', body: { slug: 'jetpack', status: 'active' } },
				'Install and activate the plugin “jetpack” on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins/akismet', apiNamespace: '', bodyFile: 'activate.json' },
				'Activate the plugin “akismet” on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins/akismet/akismet', bodyFiles: { status: 'status.txt' } },
				'Activate the plugin “akismet/akismet” on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins/akismet', apiNamespace: '', body: { active: false } },
				'Deactivate the plugin “akismet” on https://live.example.com',
			],
			[
				{ method: 'PUT', path: '/plugins/akismet/akismet', body: { status: 'active' } },
				'Activate the plugin “akismet/akismet” on https://live.example.com',
			],
			[
				{ method: 'POST', path: '/plugins/akismet/akismet', body: { status: 'inactive' } },
				'Deactivate the plugin “akismet/akismet” on https://live.example.com',
			],
			[
				{
					method: 'POST',
					path: '/themes/mine',
					apiNamespace: '',
					body: { theme: 'twentytwentyfive' },
				},
				'Switch the theme of https://live.example.com to “twentytwentyfive”',
			],
		] as const ) {
			expect( await send( request ), heading ).toMatch( /^Not run:/ );
			expect( host.confirm ).toHaveBeenLastCalledWith(
				expect.objectContaining( { question: heading } )
			);
		}
		expect( host.wpcom.request ).not.toHaveBeenCalled();
		expect( host.confirm ).toHaveBeenCalledWith(
			expect.objectContaining( {
				confirmation: { details: [ 'Request: DELETE /sites/123/posts/5' ] },
			} )
		);
		await send( { siteId: 456, method: 'DELETE', path: '/posts/5' } );
		expect( host.confirm ).toHaveBeenLastCalledWith(
			expect.objectContaining( { question: 'Delete /posts/5 on WordPress.com site 456' } )
		);

		vi.mocked( host.confirm! ).mockClear();
		const routine = [
			{ method: 'GET', path: '/plugins', apiNamespace: '' },
			{ method: 'POST', path: '/posts/5', body: { title: 'Hello' } },
			{ method: 'PUT', path: '/pages/4', body: { content: 'Hi' } },
			{ method: 'POST', path: '/plugins/akismet', apiNamespace: '', body: { autoupdate: true } },
		];
		for ( const request of routine ) {
			await send( request );
		}
		expect( host.confirm ).not.toHaveBeenCalled();
		expect( host.wpcom.request ).toHaveBeenCalledTimes( routine.length );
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
} );
