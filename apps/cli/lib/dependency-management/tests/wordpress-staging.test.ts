import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { downloadFile } from '@studio/common/lib/download-file';
import { extractZip } from '@studio/common/lib/extract-zip';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadWordPress } from '../wordpress';

vi.mock( '@studio/common/lib/download-file', () => ( { downloadFile: vi.fn() } ) );
vi.mock( '@studio/common/lib/extract-zip', () => ( { extractZip: vi.fn() } ) );
const state = vi.hoisted( () => ( { finalFolder: '' } ) );
vi.mock( '../paths', () => ( { getWordPressVersionPath: () => state.finalFolder } ) );
let root: string;
afterEach( async () => {
	vi.restoreAllMocks();
	if ( root ) await fs.rm( root, { recursive: true, force: true } );
} );

it( 'downloads and extracts WordPress inside one private directory without reusing the fixed parent', async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'wordpress-staging-test-' ) );
	vi.spyOn( os, 'tmpdir' ).mockReturnValue( root );
	state.finalFolder = path.join( root, 'installed' );
	const planted = path.join( root, 'wordpress-download-' );
	await fs.mkdir( planted, { mode: 0o777 } );
	await fs.writeFile( path.join( planted, 'marker' ), 'untouched' );
	let staging = '';
	vi.mocked( downloadFile ).mockImplementation( async ( _url, archive ) => {
		staging = path.dirname( archive );
		expect( path.dirname( staging ) ).toBe( root );
		expect( staging ).not.toBe( planted );
		if ( process.platform !== 'win32' )
			expect( ( await fs.stat( staging ) ).mode & 0o777 ).toBe( 0o700 );
		await fs.writeFile( archive, 'download' );
	} );
	vi.mocked( extractZip ).mockImplementation( async ( archive, destination ) => {
		expect( path.dirname( archive ) ).toBe( destination );
		await fs.mkdir( path.join( destination, 'wordpress' ) );
		await fs.writeFile( path.join( destination, 'wordpress', 'index.php' ), 'wordpress' );
	} );
	await downloadWordPress();
	expect( await fs.readFile( path.join( state.finalFolder, 'index.php' ), 'utf8' ) ).toBe(
		'wordpress'
	);
	expect( await fs.readFile( path.join( planted, 'marker' ), 'utf8' ) ).toBe( 'untouched' );
	await expect( fs.stat( staging ) ).rejects.toMatchObject( { code: 'ENOENT' } );
} );
