import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'path';
import { move } from 'fs-extra';
import { assert, vi } from 'vitest';
import { runWpCliCommand, WpCliResponse } from 'cli/lib/run-wp-cli-command';
import { LoggerError } from 'cli/logger';
import { exportDatabaseToFile, exportDatabaseToMultipleFiles } from '../export-database';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'fs-extra', { spy: true } );
vi.mock( 'cli/lib/run-wp-cli-command' );

const site = { id: 'site-1', name: 'Test Site', path: '/test/site' } as ConfigSite;

function mockWpCliResult( { exitCode = 0, stdout = '', stderr = '' }, batch?: string[] ) {
	const response: Partial< WpCliResponse > = {
		exitCode: Promise.resolve( exitCode ),
		stdoutText: Promise.resolve( stdout ),
		stderrText: Promise.resolve( stderr ),
	};
	vi.mocked( runWpCliCommand ).mockImplementationOnce( async ( _, args, options ) => {
		if ( batch ) {
			const directory = options?.env?.STUDIO_TABLE_EXPORT_DIR;
			assert( directory );
			const tables = JSON.parse(
				await fs.readFile( path.join( directory, 'tables.json' ), 'utf8' )
			);
			expect( tables ).toEqual( batch );
			expect( args[ 0 ] ).toBe( 'studio-export-tables' );
			for ( const [ index, table ] of batch.entries() ) {
				expect( args.join( ' ' ) ).not.toContain( table );
				await fs.writeFile( path.join( directory, `${ index }.sql` ), table );
			}
		}
		return {
			response: response as WpCliResponse,
			[ Symbol.dispose ]: vi.fn(),
		};
	} );
}

async function captureError( promise: Promise< unknown > ): Promise< LoggerError > {
	const error = await promise.catch( ( e: unknown ) => e );
	expect( error ).toBeInstanceOf( LoggerError );
	return error as LoggerError;
}

describe( 'export-database', () => {
	let consoleErrorSpy: ReturnType< typeof vi.spyOn >;

	beforeEach( () => {
		vi.clearAllMocks();
		consoleErrorSpy = vi.spyOn( console, 'error' ).mockImplementation( () => {} );
	} );

	afterEach( () => {
		consoleErrorSpy.mockRestore();
	} );

	describe( 'exportDatabaseToFile', () => {
		it( 'moves the exported file to its destination on success', async () => {
			mockWpCliResult( {} );
			vi.mocked( move ).mockImplementationOnce( async () => {} );

			await exportDatabaseToFile( site, '/dest/db.sql' );

			expect( move ).toHaveBeenCalledWith(
				expect.stringContaining( path.join( site.path, 'studio-backup-db-export' ) ),
				'/dest/db.sql'
			);
			expect( consoleErrorSpy ).not.toHaveBeenCalled();
		} );

		it( 'logs and includes the WP-CLI SQLite error when the export fails', async () => {
			mockWpCliResult( { exitCode: 1, stderr: 'Error: no such table: wp_options\n' } );

			const error = await captureError( exportDatabaseToFile( site, '/dest/db.sql' ) );

			expect( error.message ).toBe( 'Database export failed: Error: no such table: wp_options' );
			expect( error.code ).toBe( 'database_export' );
			expect( consoleErrorSpy ).toHaveBeenCalledWith(
				'Database export failed',
				'Error: no such table: wp_options'
			);
			expect( move ).not.toHaveBeenCalled();
		} );

		it( 'keeps the generic message when WP-CLI prints nothing to stderr', async () => {
			mockWpCliResult( { exitCode: 1 } );

			const error = await captureError( exportDatabaseToFile( site, '/dest/db.sql' ) );

			expect( error.message ).toBe( 'Database export failed' );
			expect( consoleErrorSpy ).not.toHaveBeenCalled();
		} );
	} );

	describe( 'exportDatabaseToMultipleFiles', () => {
		let destination: string;
		beforeEach( async () => {
			destination = await fs.mkdtemp( path.join( os.tmpdir(), 'db-export-' ) );
		} );

		afterEach( async () => {
			await fs.rm( destination, { recursive: true, force: true } );
		} );

		it( 'logs and includes the WP-CLI SQLite error when listing tables fails', async () => {
			mockWpCliResult( { exitCode: 1, stderr: 'Error: database disk image is malformed' } );

			const error = await captureError( exportDatabaseToMultipleFiles( site, destination ) );

			expect( error.message ).toBe(
				'Database export failed: Error: database disk image is malformed'
			);
			expect( consoleErrorSpy ).toHaveBeenCalledWith(
				'Database export failed',
				'Error: database disk image is malformed'
			);
		} );

		it( 'logs and includes the WP-CLI SQLite error when a table export fails', async () => {
			mockWpCliResult( { stdout: '["wp_options","wp_posts"]' } );
			mockWpCliResult( { stdout: 'wp_\n' } );
			mockWpCliResult(
				{
					exitCode: 1,
					stdout: 'studio-table:0\nstudio-table:1\n',
					stderr: 'Error: near "FROM": syntax error',
				},
				[ 'wp_options', 'wp_posts' ]
			);

			const error = await captureError( exportDatabaseToMultipleFiles( site, destination ) );

			expect( error.message ).toBe(
				'Database export failed for table wp_posts: Error: near "FROM": syntax error'
			);
			expect( consoleErrorSpy ).toHaveBeenCalledWith(
				'Database export failed for table wp_posts',
				'Error: near "FROM": syntax error'
			);
			expect( move ).not.toHaveBeenCalled();
			expect( await fs.readdir( destination ) ).toEqual( [] );
		} );

		it( 'exports the tables in order in one batch without the configured user tables', async () => {
			const tables = [ 'plugin_data', "owner's table", 'ntmozf_options' ];
			mockWpCliResult( {
				stdout: JSON.stringify( [ 'ntmozf_users', ...tables, 'ntmozf_usermeta' ] ),
			} );
			mockWpCliResult( { stdout: 'ntmozf_\n' } );
			mockWpCliResult( {}, tables );

			const files = await exportDatabaseToMultipleFiles( site, destination );

			expect( runWpCliCommand ).toHaveBeenCalledTimes( 3 );
			expect( files ).toEqual(
				tables.map( ( table ) => path.join( destination, `${ table }.sql` ) )
			);
			expect( await Promise.all( files.map( ( file ) => fs.readFile( file, 'utf8' ) ) ) ).toEqual(
				tables
			);
			expect( await fs.readdir( destination ) ).toHaveLength( tables.length );
		} );

		it( 'leaves existing files intact and cleans up after a failed move', async () => {
			const existing = path.join( destination, 'wp_posts.sql' );
			await fs.writeFile( existing, 'original' );
			mockWpCliResult( { stdout: '["wp_options","wp_posts"]' } );
			mockWpCliResult( { stdout: 'wp_' } );
			mockWpCliResult( {}, [ 'wp_options', 'wp_posts' ] );

			await expect( exportDatabaseToMultipleFiles( site, destination ) ).rejects.toThrow();
			expect( await fs.readdir( destination ) ).toEqual( [ 'wp_posts.sql' ] );
			expect( await fs.readFile( existing, 'utf8' ) ).toBe( 'original' );
		} );

		it( 'does not start an export if only user tables exist', async () => {
			mockWpCliResult( { stdout: '["wp_users","wp_usermeta"]' } );
			mockWpCliResult( { stdout: 'wp_' } );
			await expect( exportDatabaseToMultipleFiles( site, destination ) ).resolves.toEqual( [] );
			expect( runWpCliCommand ).toHaveBeenCalledTimes( 2 );
		} );

		it.each( [ '../outside', '..\\outside', 'wp_posts,wp_users', '' ] )(
			'rejects unsafe file or table names (%s)',
			async ( table ) => {
				mockWpCliResult( { stdout: JSON.stringify( [ table ] ) } );
				const error = await captureError( exportDatabaseToMultipleFiles( site, destination ) );
				expect( error.code ).toBe( 'database_export' );
				expect( runWpCliCommand ).toHaveBeenCalledTimes( 1 );
			}
		);

		it( 'fails when the table prefix cannot be read', async () => {
			mockWpCliResult( { stdout: '["wp_options","wp_users"]' } );
			mockWpCliResult( {
				exitCode: 1,
				stderr:
					"Error: The constant or variable 'table_prefix' is not defined in the 'wp-config.php' file.",
			} );

			const error = await captureError( exportDatabaseToMultipleFiles( site, destination ) );

			expect( error.message ).toBe(
				"Could not read the table prefix from wp-config.php: Error: The constant or variable 'table_prefix' is not defined in the 'wp-config.php' file."
			);
			expect( move ).not.toHaveBeenCalled();
		} );
	} );
} );
