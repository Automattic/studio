import fs from 'fs';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';
import { isSiteFolderDeleted } from 'cli/lib/site-folder';

describe( 'isSiteFolderDeleted', () => {
	let root: string;
	let sitePath: string;

	beforeEach( () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'site-folder-test-' ) );
		sitePath = path.join( root, 'Sites', 'bakery' );
		fs.mkdirSync( sitePath, { recursive: true } );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it( 'keeps a site whose folder has files', async () => {
		fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '' );
		await expect( isSiteFolderDeleted( sitePath ) ).resolves.toBe( false );
	} );

	it( 'counts an emptied folder as deleted', async () => {
		await expect( isSiteFolderDeleted( sitePath ) ).resolves.toBe( true );
	} );

	it( 'counts a missing folder beside other sites as deleted', async () => {
		fs.mkdirSync( path.join( root, 'Sites', 'florist' ) );
		fs.rmdirSync( sitePath );
		await expect( isSiteFolderDeleted( sitePath ) ).resolves.toBe( true );
	} );

	it( 'keeps a site whose disk is disconnected', async () => {
		fs.rmSync( path.join( root, 'Sites' ), { recursive: true } );
		await expect( isSiteFolderDeleted( sitePath ) ).resolves.toBe( false );
	} );

	it( 'keeps a site whose disk left an empty mount point', async () => {
		fs.rmdirSync( sitePath );
		await expect( isSiteFolderDeleted( sitePath ) ).resolves.toBe( false );
	} );

	it.each( [ '/Volumes/Bakery', '/mnt/bakery', '/media/bakery', '/run/media/sam/Bakery' ] )(
		'keeps a site that is the whole disk at %s',
		async ( diskPath ) => {
			vi.spyOn( fs.promises, 'stat' ).mockImplementation( async ( file ) => {
				if ( file === diskPath ) {
					throw Object.assign( new Error( 'no such file' ), { code: 'ENOENT' } );
				}
				return { isDirectory: () => true } as fs.Stats;
			} );
			vi.spyOn( fs.promises, 'readdir' ).mockResolvedValue( [ 'Another disk' ] as never );
			await expect( isSiteFolderDeleted( diskPath ) ).resolves.toBe( false );
		}
	);

	it( 'keeps a site whose folder cannot be read', async () => {
		vi.spyOn( fs.promises, 'readdir' ).mockRejectedValueOnce(
			Object.assign( new Error( 'permission denied' ), { code: 'EACCES' } )
		);
		await expect( isSiteFolderDeleted( sitePath ) ).resolves.toBe( false );
	} );
} );
