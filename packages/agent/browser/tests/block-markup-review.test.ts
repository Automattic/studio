import { mkdtemp, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFileTools } from '@studio/agent/browser/file-tools';
import { validateBlocks } from '@studio/agent/core/block-validator';
import { createFakeHost } from '../../node/tests/fake-host';
import { createDiskLiveSite } from './disk-live-site';

vi.mock( '@studio/agent/core/block-validator', () => ( { validateBlocks: vi.fn() } ) );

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
