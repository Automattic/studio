import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindTool, type ToolResult } from '@studio/agent/node/tools/define-tool';
import { createPresentDesignOptionsTool } from '@studio/agent/node/tools/present-design-options';
import { captureScreenshotBuffer } from '@studio/agent/node/tools/screenshot-helpers';
import { createFakeHost } from './fake-host';

vi.mock( '@studio/agent/node/screenshot-storage', () => ( {
	resolveScreenshotDirectory: async () => os.tmpdir(),
} ) );
vi.mock( '@studio/agent/node/tools/screenshot-helpers', () => ( {
	captureScreenshotBuffer: vi.fn( async () => ( {
		buffer: Buffer.from( 'jpeg' ),
		contentHeight: 900,
	} ) ),
	saveScreenshotFile: async () => ( { path: '/tmp/design-options.jpg' } ),
} ) );

const args = {
	catalog: 'layouts' as const,
	question: 'Which layout should I build?',
	options: [
		{ label: 'Broadsheet', description: 'Newspaper columns.', preview: '<p>A</p>' },
		{ label: 'Collage', description: 'Overlapping photos.', preview: '<p>B</p>' },
	],
};

const presentDesignOptions = (
	options?: Parameters< typeof createPresentDesignOptionsTool >[ 0 ]
) => bindTool( createPresentDesignOptionsTool( options ), createFakeHost() );

const textOf = ( result: ToolResult ) =>
	result.content.map( ( block ) => ( block.type === 'text' ? block.text : '' ) ).join( '\n' );

describe( 'present_design_options', () => {
	it( 'hands the options back as a numbered grid when it cannot ask the user', async () => {
		const result = await presentDesignOptions().rawHandler( args );

		expect( result.content[ 0 ] ).toMatchObject( { type: 'image', mimeType: 'image/jpeg' } );
		expect( textOf( result ) ).toContain(
			'![Which layout should I build?](/tmp/design-options.jpg)'
		);
		expect( textOf( result ) ).toContain( '2. Collage: Overlapping photos.' );
		expect( result._meta ).toBeUndefined();
	} );

	it( 'gives a picker the previews and tells the agent to end its turn', async () => {
		const result = await presentDesignOptions( { picker: true } ).rawHandler( args );

		expect( textOf( result ) ).toContain( 'end your turn now' );
		expect( result._meta ).toEqual( {
			question: 'Which layout should I build?',
			options: [
				expect.objectContaining( {
					label: 'Broadsheet',
					image: expect.stringMatching( /^data:image\/jpeg;base64,/ ),
				} ),
				expect.objectContaining( { label: 'Collage' } ),
			],
		} );
		const choices = result.content.at( -1 );
		expect( choices?.type === 'text' && JSON.parse( choices.text ) ).toEqual( {
			question: 'Which layout should I build?',
			options: [
				{ label: 'Broadsheet', description: 'Newspaper columns.' },
				{ label: 'Collage', description: 'Overlapping photos.' },
			],
		} );
	} );

	describe( 'preview images', () => {
		const PNG = Buffer.from( '89504e470d0a1a0a0000000d49484452', 'hex' );
		let sitesRoot: string;
		let outside: string;

		beforeEach( async () => {
			vi.mocked( captureScreenshotBuffer ).mockClear();
			sitesRoot = await mkdtemp( path.join( os.tmpdir(), 'studio-design-sites-' ) );
			outside = await mkdtemp( path.join( os.tmpdir(), 'studio-design-outside-' ) );
			await mkdir( path.join( sitesRoot, 'my-site' ) );
		} );

		afterEach( async () => {
			await rm( sitesRoot, { recursive: true, force: true } );
			await rm( outside, { recursive: true, force: true } );
		} );

		const present = ( preview: string ) =>
			bindTool( createPresentDesignOptionsTool(), createFakeHost( sitesRoot ) ).rawHandler( {
				...args,
				options: [ { ...args.options[ 0 ], preview }, args.options[ 1 ] ],
			} );

		const renderedHtml = () =>
			vi
				.mocked( captureScreenshotBuffer )
				.mock.calls.map( ( [ target ] ) => ( 'html' in target ? target.html : '' ) );

		it( 'inlines images from a site and renders previews without scripts or outside requests', async () => {
			const image = path.join( sitesRoot, 'my-site', 'hero.png' );
			await writeFile( image, PNG );

			await present( `<img src="${ pathToFileURL( image ).href }">` );

			expect( renderedHtml() ).toContain(
				`<img src="data:image/png;base64,${ PNG.toString( 'base64' ) }">`
			);
			const options = vi.mocked( captureScreenshotBuffer ).mock.calls[ 0 ][ 2 ];
			expect( options.javaScriptEnabled ).toBe( false );
			expect( options.allowUrl?.( 'data:image/png;base64,AAAA' ) ).toBe( true );
			expect( options.allowUrl?.( 'https://fonts.gstatic.com/s/inter.woff2' ) ).toBe( true );
			expect( options.allowUrl?.( 'http://127.0.0.1:9999/' ) ).toBe( false );
			expect( options.allowUrl?.( 'https://attacker.example/?d=1' ) ).toBe( false );
			expect( options.allowUrl?.( pathToFileURL( image ).href ) ).toBe( false );
		} );

		it( 'refuses a file outside the sites, whatever it is named', async () => {
			const config = path.join( outside, 'config.json' );
			await writeFile( config, '{"token":"secret"}' );

			await expect(
				present( `<img src="${ pathToFileURL( config ).href }?x.png">` )
			).rejects.toThrow( 'Preview image outside the Studio sites' );
			expect( renderedHtml().join( '' ) ).not.toContain( 'secret' );
		} );

		it( 'refuses a site file that is not an image', async () => {
			const fake = path.join( sitesRoot, 'my-site', 'wp-config.png' );
			await writeFile( fake, "<?php define( 'DB_PASSWORD', 'secret' );" );

			await expect( present( `<img src="${ fake }">` ) ).rejects.toThrow(
				'Preview image is not a PNG, JPEG or WebP file'
			);
			expect( renderedHtml().join( '' ) ).not.toContain( 'base64' );
		} );
	} );
} );
