import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bindTool, type ToolResult } from '@studio/agent/node/tools/define-tool';
import { createPresentDesignOptionsTool } from '@studio/agent/node/tools/present-design-options';
import { createFakeHost } from './fake-host';
import type { LiveSiteAccess } from '@studio/providers';

vi.mock( '@studio/agent/node/screenshot-storage', () => ( {
	resolveScreenshotDirectory: async () => os.tmpdir(),
} ) );
const { captureScreenshotBuffer } = vi.hoisted( () => ( {
	captureScreenshotBuffer: vi.fn( async ( _page: { html: string } ) => ( {
		buffer: Buffer.from( 'jpeg' ),
		contentHeight: 900,
	} ) ),
} ) );
vi.mock( '@studio/agent/node/tools/screenshot-helpers', () => ( {
	captureScreenshotBuffer,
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
	options?: Parameters< typeof createPresentDesignOptionsTool >[ 0 ],
	liveSite?: LiveSiteAccess
) => bindTool( createPresentDesignOptionsTool( options ), createFakeHost(), undefined, liveSite );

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

	it( 'inlines the images a preview references, read where the site keeps them', async () => {
		const read = vi.fn( async () => Buffer.from( 'webp' ) );
		const preview = '<img src="/var/www/html/wp-content/uploads/hero.webp">';

		await presentDesignOptions( {}, { files: { read } } as unknown as LiveSiteAccess ).rawHandler( {
			...args,
			options: args.options.map( ( option ) => ( { ...option, preview } ) ),
		} );

		expect( read ).toHaveBeenCalledWith(
			path.resolve( '/var/www/html/wp-content/uploads/hero.webp' )
		);
		expect( captureScreenshotBuffer.mock.calls[ 0 ][ 0 ].html ).toBe(
			`<img src="data:image/webp;base64,${ Buffer.from( 'webp' ).toString( 'base64' ) }">`
		);
	} );
} );
