/**
 * @vitest-environment node
 *
 * `studio wp db import` on a SQLite site must not report success after a MySQL dump
 * or a broken SQL file empties the database. Requires `npm run cli:build`.
 */
import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	runCli,
	setupCliEnv,
	type CliEnv,
} from '../site/tests/helpers/cli-e2e';

async function wpTableCount( env: CliEnv, sitePath: string ): Promise< number > {
	const result = await runCli( [ 'wp', 'db', 'tables', '--path', sitePath ], env );
	expect( result.code, result.stderr ).toBe( 0 );
	return result.stdout
		.split( '\n' )
		.map( ( line ) => line.trim() )
		.filter( ( line ) => line.startsWith( 'wp_' ) ).length;
}

async function createStoppedSite( env: CliEnv, name: string, dirName: string ): Promise< string > {
	const sitePath = path.join( env.sitesDir, dirName );
	const result = await runCli(
		[
			'site',
			'create',
			'--name',
			name,
			'--path',
			sitePath,
			'--wp',
			'latest',
			'--no-start',
			'--skip-browser',
			'--skip-log-details',
		],
		env
	);
	expect( result.code, result.stderr ).toBe( 0 );
	return sitePath;
}

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio wp db import', () => {
	let env: CliEnv;
	let sourcePath: string;
	let targetPath: string;

	beforeAll( async () => {
		env = setupCliEnv();
		sourcePath = await createStoppedSite( env, 'DB Import Source', 'db-import-source' );
		targetPath = await createStoppedSite( env, 'DB Import Target', 'db-import-target' );
	}, 240_000 );

	afterAll( async () => {
		if ( ! env ) {
			return;
		}
		await runCli( [ 'site', 'stop', '--all' ], env );
		await cleanupCliEnv( env );
	}, 60_000 );

	it(
		'rejects a MySQL dump from studio export and keeps the site database',
		{ tags: [ 'e2e' ], timeout: 60_000 },
		async () => {
			const dumpPath = path.join( env.root, 'db.sql' );
			const exported = await runCli(
				[ 'export', dumpPath, '--mode', 'db', '--path', sourcePath ],
				env
			);
			expect( exported.code, exported.stderr ).toBe( 0 );
			expect( fs.readFileSync( dumpPath, 'utf8' ) ).toContain( 'ENGINE=InnoDB' );

			const tablesBefore = await wpTableCount( env, targetPath );
			expect( tablesBefore ).toBeGreaterThan( 0 );

			const imported = await runCli(
				[ 'wp', 'db', 'import', dumpPath, '--path', targetPath ],
				env
			);
			expect( imported.code ).not.toBe( 0 );
			expect( `${ imported.stdout }\n${ imported.stderr }` ).toContain( 'studio import' );
			expect( `${ imported.stdout }\n${ imported.stderr }` ).not.toContain( 'Success: Imported' );
			expect( await wpTableCount( env, targetPath ) ).toBe( tablesBefore );

			const blogname = await runCli(
				[ 'wp', 'option', 'get', 'blogname', '--path', targetPath ],
				env
			);
			expect( blogname.code, blogname.stderr ).toBe( 0 );
		}
	);

	it(
		'imports a SQLite dump whose tables and posts mention MySQL',
		{ tags: [ 'e2e' ], timeout: 60_000 },
		async () => {
			const dumpPath = path.join( env.root, 'sqlite.sql' );
			// `wp db export` needs the sqlite3 CLI, which CI images do not ship. Write a SQLite
			// dump whose values mention MySQL, so the import path is what this test covers.
			fs.writeFileSync(
				dumpPath,
				[
					'PRAGMA foreign_keys=OFF;',
					'BEGIN TRANSACTION;',
					"UPDATE `wp_options` SET option_value = 'Imported From Sqlite Dump' WHERE option_name = 'blogname';",
					"INSERT INTO `wp_options` ( option_name, option_value, autoload ) VALUES ( 'sqlite_dump_note', 'SET NAMES utf8; LOCK TABLES; AUTO_INCREMENT', 'yes' );",
					'COMMIT;',
					'',
				].join( '\n' )
			);

			const imported = await runCli(
				[ 'wp', 'db', 'import', dumpPath, '--path', targetPath ],
				env
			);
			expect( imported.code, imported.stderr ).toBe( 0 );

			const blogname = await runCli(
				[ 'wp', 'option', 'get', 'blogname', '--path', targetPath ],
				env
			);
			expect( blogname.code, blogname.stderr ).toBe( 0 );
			expect( blogname.stdout ).toContain( 'Imported From Sqlite Dump' );
		}
	);

	it(
		'fails a broken SQL dump and keeps the site database',
		{ tags: [ 'e2e' ], timeout: 60_000 },
		async () => {
			const dumpPath = path.join( env.root, 'broken.sql' );
			fs.writeFileSync(
				dumpPath,
				'DROP TABLE IF EXISTS wp_options;\nCREATE TABLE wp_options ( this is not valid );\n'
			);

			const tablesBefore = await wpTableCount( env, targetPath );
			expect( tablesBefore ).toBeGreaterThan( 0 );

			const imported = await runCli(
				[ 'wp', 'db', 'import', dumpPath, '--path', targetPath ],
				env
			);
			expect( imported.code ).not.toBe( 0 );
			expect( `${ imported.stdout }\n${ imported.stderr }` ).toContain(
				'existing database was left unchanged'
			);
			expect( `${ imported.stdout }\n${ imported.stderr }` ).not.toContain( 'Success: Imported' );
			expect( await wpTableCount( env, targetPath ) ).toBe( tablesBefore );

			const blogname = await runCli(
				[ 'wp', 'option', 'get', 'blogname', '--path', targetPath ],
				env
			);
			expect( blogname.code, blogname.stderr ).toBe( 0 );
		}
	);
} );
