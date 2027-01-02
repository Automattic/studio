import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFileTools } from '@studio/agent/browser/file-tools';
import { validateBlocks } from '@studio/agent/core/block-validator';
import { createFakeHost } from '../../node/tests/fake-host';
import { createDiskLiveSite } from './disk-live-site';

vi.mock( '@studio/agent/core/block-validator', async ( importOriginal ) => ( {
	...( await importOriginal< object >() ),
	validateBlocks: vi.fn(),
} ) );

const block = ( text: string, attributes = '' ) =>
	`<!-- wp:paragraph --><p${ attributes }>${ text }</p><!-- /wp:paragraph -->`;
const valid = { totalBlocks: 1, validBlocks: 1, invalidBlocks: 0, results: [] };

let root: string;
beforeEach( async () => {
	root = await mkdtemp( path.join( os.tmpdir(), 'studio-block-review-' ) );
	vi.mocked( validateBlocks ).mockReset();
} );
afterEach( () => rm( root, { recursive: true, force: true } ) );

async function write( content: string ) {
	const tool = createFileTools( createDiskLiveSite( root ), createFakeHost( root ) ).find(
		( { name } ) => name === 'Write'
	)!;
	const result = await tool.execute( 'call', { path: 'page.html', content } as never );
	return JSON.stringify( result.content );
}

it( 'checks all the blocks of a valid file in one trip to the browser', async () => {
	vi.mocked( validateBlocks ).mockResolvedValue( valid );
	expect( await write( `${ block( 'One' ) }\n${ block( 'Two' ) }` ) ).toContain(
		'2 block(s) checked'
	);
	expect( validateBlocks ).toHaveBeenCalledOnce();
} );

it( 'fixes only the invalid block of a file', async () => {
	const wrong = block( 'Two', ' class="extra"' );
	vi.mocked( validateBlocks ).mockImplementation( async ( markup ) =>
		markup.includes( 'extra' )
			? {
					...valid,
					validBlocks: 0,
					invalidBlocks: 1,
					proposedFix: { fixedContent: block( 'Two' ), report: valid },
			  }
			: valid
	);
	expect( await write( `${ block( 'One' ) }\n\n${ wrong }\n` ) ).toContain( 'fix applied' );
	expect( await readFile( path.join( root, 'page.html' ), 'utf8' ) ).toBe(
		`${ block( 'One' ) }\n\n${ block( 'Two' ) }\n`
	);
} );

it( 'names the classes a long fix changed in place of its diff', async () => {
	const long = 'word '.repeat( 800 );
	const wrong = block( long, ' class="mine"' );
	vi.mocked( validateBlocks ).mockResolvedValue( {
		...valid,
		validBlocks: 0,
		invalidBlocks: 1,
		proposedFix: { fixedContent: block( long, ' class="wp-block-paragraph"' ), report: valid },
	} );
	const result = await write( wrong );
	expect( result ).toContain( 'Classes added: wp-block-paragraph.' );
	expect( result ).toContain( 'Classes removed: mine.' );
	expect( result ).not.toContain( '@@' );
	expect( result.length ).toBeLessThan( 1000 );
} );

it( 'shows the diff of a short fix', async () => {
	vi.mocked( validateBlocks ).mockResolvedValue( {
		...valid,
		validBlocks: 0,
		invalidBlocks: 1,
		proposedFix: { fixedContent: block( 'Two' ), report: valid },
	} );
	const result = await write( block( 'Two', ' class="extra"' ) );
	expect( result ).toContain( '@@' );
	expect( result ).toContain( 'class=\\"extra\\"' );
} );

it( 'checks the file Edit finds under another spelling of its path', async () => {
	vi.mocked( validateBlocks ).mockResolvedValue( valid );
	await writeFile( path.join( root, 'about us.html' ), block( 'Old' ) );
	const tool = createFileTools( createDiskLiveSite( root ), createFakeHost( root ) ).find(
		( { name } ) => name === 'Edit'
	)!;
	const result = await tool.execute( 'call', {
		path: 'about\u00A0us.html',
		edits: [ { oldText: 'Old', newText: 'New' } ],
	} as never );
	expect( JSON.stringify( result.content ) ).toContain( '1 block(s) checked' );
} );
