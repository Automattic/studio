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

	it( 'imports what studio wp db export wrote', { tags: [ 'e2e' ], timeout: 60_000 }, async () => {
		const dumpPath = path.join( env.root, 'sqlite.sql' );
		const wp = ( sitePath: string, ...args: string[] ) =>
			runCli( [ 'wp', ...args, '--path', sitePath ], env );
		await wp(
			sourcePath,
			'post',
			'create',
			'--post_title=Exported',
			'--post_content=SET NAMES utf8'
		);
		expect( await wp( sourcePath, 'db', 'export', dumpPath ) ).toMatchObject( { code: 0 } );

		expect( await wp( targetPath, 'db', 'import', dumpPath ) ).toMatchObject( { code: 0 } );
		const titles = await wp(
			targetPath,
			'post',
			'list',
			'--post_status=any',
			'--field=post_title'
		);
		expect( titles.stdout ).toContain( 'Exported' );
	} );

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
