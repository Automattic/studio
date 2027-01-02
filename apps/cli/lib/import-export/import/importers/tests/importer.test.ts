import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ensureDir, WpressImporter } from '../importer';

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

describe( 'WpressImporter.prepareSqlFile', () => {
	async function prepareSqlBuffer( sql: Buffer ) {
		const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-wpress-' ) );
		const file = path.join( dir, 'database.sql' );
		const importer = new WpressImporter( {
			extractionDirectory: dir,
			wpConfig: '',
			sqlFiles: [ file ],
			wpContentFiles: [],
			wpContentDirectory: '',
		} );

		try {
			fs.writeFileSync( file, sql );
			await importer[ 'prepareSqlFile' ]( file );
			return fs.readFileSync( file );
		} finally {
			fs.rmSync( dir, { recursive: true, force: true } );
		}
	}

	async function prepareSql( sql: string ) {
		return ( await prepareSqlBuffer( Buffer.from( sql, 'utf8' ) ) ).toString( 'utf8' );
	}

	it( 'preserves separators in serialized values and SQL line endings', async () => {
		const value = 's:11:"a\u2028b\u2029c\rd";';
		const sql = `INSERT INTO SERVMASK_PREFIX_options VALUES ('${ value }');\r\n`;
		expect( await prepareSql( sql ) ).toBe( `INSERT INTO wp_options VALUES ('${ value }');\r\n` );
	} );

	it( 'replaces a prefix across the 64 KiB read boundary without adding a newline', async () => {
		const padding = ' '.repeat( 64 * 1024 - 5 );
		const result = await prepareSql( padding + 'SERVMASK_PREFIX_posts' );
		expect( result.slice( padding.length ) ).toBe( 'wp_posts' );
	} );

	it( 'replaces multiple prefixes in ordinary SQL', async () => {
		const sql = 'SELECT * FROM SERVMASK_PREFIX_posts JOIN SERVMASK_PREFIX_users;\n';
		expect( await prepareSql( sql ) ).toBe( 'SELECT * FROM wp_posts JOIN wp_users;\n' );
	} );

	it( 'preserves non-UTF-8 bytes verbatim', async () => {
		const input = Buffer.concat( [
			Buffer.from( "INSERT INTO SERVMASK_PREFIX_options VALUES ('caf" ),
			Buffer.from( [ 0xe9 ] ),
			Buffer.from( "');\n" ),
		] );
		const expected = Buffer.concat( [
			Buffer.from( "INSERT INTO wp_options VALUES ('caf" ),
			Buffer.from( [ 0xe9 ] ),
			Buffer.from( "');\n" ),
		] );
		expect( await prepareSqlBuffer( input ) ).toEqual( expected );
	} );

	it( 'leaves empty files empty', async () => {
		expect( await prepareSql( '' ) ).toBe( '' );
	} );
} );
