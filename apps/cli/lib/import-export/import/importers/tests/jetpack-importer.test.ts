import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ImportEvents } from '@studio/common/lib/import-export-events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWpCliCommand, type WpCliResponse } from 'cli/lib/run-wp-cli-command';
import { JetpackImporter } from '../importer';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'cli/lib/run-wp-cli-command' );

class TestImporter extends JetpackImporter {
	run( site: ConfigSite ) {
		return this.importSqlFiles( site, this.backup.sqlFiles );
	}
}

describe( 'Jetpack SQL imports', () => {
	let root: string;
	let site: ConfigSite;
	let files: string[];
	let importer: TestImporter;
	let staged: string[];
	const progress = vi.fn();

	beforeEach( async () => {
		vi.resetAllMocks();
		root = await fs.mkdtemp( path.join( os.tmpdir(), 'import-' ) );
		site = { id: 'test', path: path.join( root, 'site' ), phpVersion: '8.4' } as ConfigSite;
		const extractionDirectory = path.join( root, 'extracted' );
		await fs.mkdir( site.path );
		await fs.mkdir( extractionDirectory );
		files = [ "a quote's.sql", 'b.sql' ].map( ( name ) => path.join( extractionDirectory, name ) );
		await Promise.all( files.map( ( file, index ) => fs.writeFile( file, String( index ) ) ) );
		importer = new TestImporter( {
			extractionDirectory,
			sqlFiles: files,
			wpConfig: '',
			wpContentDirectory: 'wp-content',
			wpContentFiles: [],
		} );
		importer.on( ImportEvents.IMPORT_DATABASE_PROGRESS, progress );
	} );

	afterEach( async () => {
		await fs.rm( root, { recursive: true, force: true } );
	} );

	function reply( output: string[], code = 0 ) {
		vi.mocked( runWpCliCommand ).mockImplementation( async ( _, _args, options ) => {
			const dir = options?.env?.STUDIO_IMPORT_DIR;
			if ( dir ) {
				staged = await Promise.all(
					[ '0.sql', '1.sql' ].map( ( file ) => fs.readFile( path.join( dir, file ), 'utf8' ) )
				);
			}
			return {
				response: {
					exitCode: Promise.resolve( code ),
					stdout: Readable.from( output ),
					stderrText: Promise.resolve( '' ),
				} as WpCliResponse,
				[ Symbol.dispose ]: vi.fn(),
			};
		} );
	}

	it( 'imports separate files in order with one command and reports their original names', async () => {
		reply( [ 'notice\nstudio-im', 'port:0\r\nstudio-import:1\nstudio-import:done\n' ] );
		await importer.run( site );
		expect( runWpCliCommand ).toHaveBeenCalledOnce();
		const [ , args, options ] = vi.mocked( runWpCliCommand ).mock.calls[ 0 ];
		expect( options ).toMatchObject( {
			requireSqliteCliCommand: true,
			phpVersion: '8.4',
			streamStdout: true,
			env: { STUDIO_IMPORT_COUNT: '2' },
		} );
		expect( args.join( ' ' ) ).not.toContain( "a quote's.sql" );
		expect( staged ).toEqual( [ '0', '1' ] );
		expect( progress.mock.calls.flat() ).toEqual(
			files.map( ( file, index ) => ( {
				currentFile: path.basename( file ),
				processedFiles: index + 1,
				totalFiles: 2,
			} ) )
		);
		expect( await fs.readdir( path.dirname( files[ 0 ] ) ) ).toEqual( [] );
	} );

	it.each( [ 0, 1 ] )(
		'rejects an incomplete batch even on exit %i and removes the staged files',
		async ( code ) => {
			reply( [ 'studio-import:0\n' ], code );
			await expect( importer.run( site ) ).rejects.toMatchObject( { code: 'database_import' } );
			expect( progress ).toHaveBeenCalledOnce();
			expect( await fs.readdir( path.dirname( files[ 0 ] ) ) ).toEqual( [] );
		}
	);

	it( 'leaves files outside the extraction directory in place', async () => {
		const outside = path.join( site.path, 'outside.sql' );
		await fs.rename( files[ 1 ], outside );
		files[ 1 ] = outside;
		await expect( importer.run( site ) ).rejects.toMatchObject( { code: 'database_import' } );
		expect( runWpCliCommand ).not.toHaveBeenCalled();
		expect( await fs.readFile( outside, 'utf8' ) ).toBe( '1' );
		expect( await fs.readdir( path.dirname( files[ 0 ] ) ) ).toEqual( [] );
	} );

	it( 'keeps a single file on the ordinary sqlite import path', async () => {
		files.pop();
		reply( [] );
		await importer.run( site );
		expect( vi.mocked( runWpCliCommand ).mock.calls[ 0 ][ 1 ].slice( 0, 2 ) ).toEqual( [
			'sqlite',
			'import',
		] );
		expect( await fs.readdir( site.path ) ).toEqual( [] );
	} );
} );
