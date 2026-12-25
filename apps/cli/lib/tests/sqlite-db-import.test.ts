/**
 * @vitest-environment node
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
	looksLikeMysqlDump,
	maybeImportSqliteDatabase,
	parseDbImportArgs,
} from 'cli/lib/sqlite-db-import';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const MYSQL_DUMP = `SET @OLD_TIME_ZONE=@@TIME_ZONE, TIME_ZONE='+00:00';
DROP TABLE IF EXISTS \`wp_options\`;
CREATE TABLE \`wp_options\` (
  \`option_id\` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  \`option_name\` varchar(191) NOT NULL DEFAULT '',
  PRIMARY KEY (\`option_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`;

const SQLITE_DUMP = `PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
DROP TABLE IF EXISTS wp_options;
CREATE TABLE wp_options (option_id INTEGER PRIMARY KEY, option_name TEXT);
INSERT INTO wp_options VALUES (1, 'imported');
COMMIT;
`;

const BROKEN_SQLITE_DUMP = `DROP TABLE IF EXISTS wp_options;
CREATE TABLE wp_options ( this is not valid );
`;

function sqlite( dbPath: string, sql: string ): string {
	const db = new DatabaseSync( dbPath );
	try {
		if ( /^\s*SELECT\b/i.test( sql ) ) {
			const row = db.prepare( sql ).get() as Record< string, unknown > | undefined;
			return row ? String( Object.values( row )[ 0 ] ) : '';
		}
		db.exec( sql );
		return '';
	} finally {
		db.close();
	}
}

function createSite(): { site: ConfigSite; dbPath: string; root: string } {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-sqlite-db-import-' ) );
	const dbDir = path.join( root, 'wp-content', 'database' );
	fs.mkdirSync( dbDir, { recursive: true } );
	const dbPath = path.join( dbDir, '.ht.sqlite' );
	sqlite( dbPath, 'CREATE TABLE wp_options (option_id INTEGER PRIMARY KEY, option_name TEXT);' );
	sqlite( dbPath, "INSERT INTO wp_options VALUES (1, 'original');" );

	return {
		root,
		dbPath,
		site: {
			id: 'site-1',
			name: 'Site',
			path: root,
			port: 8881,
			phpVersion: '8.4',
		} as ConfigSite,
	};
}

describe( 'sqlite db import', () => {
	const roots: string[] = [];

	afterEach( () => {
		for ( const root of roots ) {
			fs.rmSync( root, { recursive: true, force: true } );
		}
		roots.length = 0;
	} );

	it( 'parses wp db import arguments', () => {
		expect( parseDbImportArgs( [ 'db', 'import', '/tmp/db.sql' ] ) ).toEqual( {
			file: '/tmp/db.sql',
			skipOptimization: false,
		} );
		expect( parseDbImportArgs( [ 'db', 'import', '--skip-optimization', '-' ] ) ).toEqual( {
			file: '-',
			skipOptimization: true,
		} );
		expect( parseDbImportArgs( [ 'option', 'get', 'blogname' ] ) ).toBeNull();
	} );

	it( 'detects MySQL dumps and leaves SQLite dumps alone', () => {
		expect( looksLikeMysqlDump( MYSQL_DUMP ) ).toBe( true );
		expect( looksLikeMysqlDump( SQLITE_DUMP ) ).toBe( false );
		expect( looksLikeMysqlDump( BROKEN_SQLITE_DUMP ) ).toBe( false );
	} );

	it( 'rejects a MySQL dump with a studio import hint and keeps the existing database', async () => {
		const { site, dbPath, root } = createSite();
		roots.push( root );
		const dumpPath = path.join( root, 'db.sql' );
		fs.writeFileSync( dumpPath, MYSQL_DUMP );

		const result = await maybeImportSqliteDatabase( site, [ 'db', 'import', dumpPath ] );

		expect( result?.exitCode ).toBe( 1 );
		expect( result?.stderr ).toContain( 'MySQL dump' );
		expect( result?.stderr ).toContain( 'studio import' );
		expect( result?.stdout ).not.toContain( 'Success:' );
		expect( sqlite( dbPath, 'SELECT option_name FROM wp_options;' ) ).toBe( 'original' );
	} );

	it( 'fails a broken SQL dump and restores the existing database', async () => {
		const { site, dbPath, root } = createSite();
		roots.push( root );
		const dumpPath = path.join( root, 'broken.sql' );
		fs.writeFileSync( dumpPath, BROKEN_SQLITE_DUMP );

		const result = await maybeImportSqliteDatabase( site, [ 'db', 'import', dumpPath ] );

		expect( result?.exitCode ).toBe( 1 );
		expect( result?.stderr ).toContain( 'existing database was left unchanged' );
		expect( result?.stdout ).not.toContain( 'Success:' );
		expect( sqlite( dbPath, 'SELECT option_name FROM wp_options;' ) ).toBe( 'original' );
	} );

	it( 'imports a SQLite dump', async () => {
		const { site, dbPath, root } = createSite();
		roots.push( root );
		const dumpPath = path.join( root, 'sqlite.sql' );
		fs.writeFileSync( dumpPath, SQLITE_DUMP );

		const result = await maybeImportSqliteDatabase( site, [ 'db', 'import', dumpPath ] );

		expect( result?.exitCode ).toBe( 0 );
		expect( result?.stdout ).toContain( `Success: Imported from '${ dumpPath }'.` );
		expect( sqlite( dbPath, 'SELECT option_name FROM wp_options;' ) ).toBe( 'imported' );
	} );
} );
