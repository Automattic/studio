import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runWpCliCommand, type WpCliResponse } from 'cli/lib/run-wp-cli-command';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import { ensureDir, SQLImporter } from '../importer';

describe( 'ensureDir', () => {
	let tmpDir: string;

	beforeEach( () => {
		tmpDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-ensure-dir-' ) );
	} );

	afterEach( () => {
		fs.rmSync( tmpDir, { recursive: true, force: true } );
	} );

	it( 'creates a directory that does not exist', async () => {
		const target = path.join( tmpDir, 'a', 'b', 'c' );
		await ensureDir( target );
		expect( fs.lstatSync( target ).isDirectory() ).toBe( true );
	} );

	it( 'is a no-op when the directory already exists', async () => {
		const target = path.join( tmpDir, 'existing' );
		fs.mkdirSync( target );
		await expect( ensureDir( target ) ).resolves.toBeUndefined();
		expect( fs.lstatSync( target ).isDirectory() ).toBe( true );
	} );

	it( 'replaces a non-directory file blocking the target path', async () => {
		const plugins = path.join( tmpDir, 'wp-content', 'plugins' );
		fs.mkdirSync( plugins, { recursive: true } );
		const blocker = path.join( plugins, 'akismet' );
		fs.writeFileSync( blocker, '/managed/akismet' );
		expect( fs.lstatSync( blocker ).isFile() ).toBe( true );

		await ensureDir( blocker );

		expect( fs.lstatSync( blocker ).isDirectory() ).toBe( true );
	} );

	it( 'replaces a non-directory file blocking an ancestor of the target path', async () => {
		const plugins = path.join( tmpDir, 'wp-content', 'plugins' );
		fs.mkdirSync( plugins, { recursive: true } );
		const blocker = path.join( plugins, 'akismet' );
		fs.writeFileSync( blocker, '/managed/akismet' );

		const deeper = path.join( blocker, '_inc' );
		await ensureDir( deeper );

		expect( fs.lstatSync( blocker ).isDirectory() ).toBe( true );
		expect( fs.lstatSync( deeper ).isDirectory() ).toBe( true );
	} );
} );

vi.mock( 'cli/lib/run-wp-cli-command' );
vi.mock( 'cli/lib/sqlite-integration', () => ( { keepSqliteIntegrationUpdated: vi.fn() } ) );
vi.mock( '../../update-site-url', () => ( { updateSiteUrl: vi.fn() } ) );

describe( 'SQL import table prefix', () => {
	let directory: string;
	beforeEach( () => {
		vi.resetAllMocks();
		directory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-import-prefix-' ) );
		fs.writeFileSync( path.join( directory, 'wp-config.php' ), "<?php $table_prefix = 'wp_';" );
		fs.writeFileSync( path.join( directory, 'dump.sql' ), 'SELECT 1;' );
	} );
	afterEach( () => {
		vi.restoreAllMocks();
		fs.rmSync( directory, { recursive: true, force: true } );
	} );

	async function importTables( names: string[] ) {
		vi.mocked( runWpCliCommand ).mockImplementation( async ( _site, args ) => ( {
			response: {
				exitCode: Promise.resolve( 0 ),
				stdoutText: Promise.resolve( args[ 1 ] === 'tables' ? JSON.stringify( names ) : '' ),
				stderrText: Promise.resolve( '' ),
			} as WpCliResponse,
			[ Symbol.dispose ]: vi.fn(),
		} ) );
		await new SQLImporter( {
			extractionDirectory: directory,
			sqlFiles: [ path.join( directory, 'dump.sql' ) ],
			wpConfig: '',
			wpContentDirectory: '',
			wpContentFiles: [],
		} ).import( { id: 'test', path: directory } as ConfigSite );
	}

	it.each( [ '--exec=phpinfo();#', '../wp_', 'wp$_', 'wp_\n' ] )(
		'leaves the config unchanged and warns for prefix %j',
		async ( prefix ) => {
			const warning = vi.spyOn( console, 'warn' ).mockImplementation( () => {} );
			await importTables( [ `${ prefix }options` ] );
			expect(
				vi.mocked( runWpCliCommand ).mock.calls.some( ( [ , args ] ) => args[ 0 ] === 'config' )
			).toBe( false );
			expect( fs.readFileSync( path.join( directory, 'wp-config.php' ), 'utf8' ) ).toContain(
				"$table_prefix = 'wp_'"
			);
			expect( warning ).toHaveBeenCalled();
		}
	);

	it( 'switches to the shortest valid options table prefix', async () => {
		await importTables( [ 'wp2_2_options', 'wp2_options' ] );
		expect( runWpCliCommand ).toHaveBeenCalledWith(
			expect.objectContaining( { path: directory } ),
			[ 'config', 'set', 'table_prefix', 'wp2_', '--type=variable' ],
			expect.anything()
		);
	} );
} );
