/**
 * @vitest-environment node
 *
 * Real end-to-end tests for `studio import` and the site it replaces: a running
 * site runs again afterwards, and a checkpoint brings the old one back.
 *
 * Requires the CLI to be built first (`npm run cli:build`); the suite skips
 * itself otherwise. Tagged `e2e`, which the CLI E2E Tests job runs (see docs/testing.md).
 */
import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	runCli,
	setupCliEnv,
	type CliEnv,
} from '../site/tests/helpers/cli-e2e';
import {
	assertImportedBackup,
	assertServesBackup,
	BACKUP_BLOGNAME,
	BACKUPS,
	createStoppedSite,
	wpLines,
} from './helpers/import-e2e';

/**
 * Whether the CLI reports the site at `sitePath` as running, via
 * `studio site list --format json` (stdout is clean JSON; progress goes to stderr).
 */
async function isSiteRunningPerCliList( env: CliEnv, sitePath: string ): Promise< boolean > {
	const result = await runCli( [ 'site', 'list', '--format', 'json' ], env );
	expect( result.code, result.stderr ).toBe( 0 );
	const sites = JSON.parse( result.stdout.trim() ) as Array< {
		path?: string;
		running?: boolean;
	} >;
	return sites.find( ( site ) => site.path === sitePath )?.running === true;
}

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio import into a site in use', () => {
	let env: CliEnv;

	beforeAll( () => {
		env = setupCliEnv();
	} );

	afterAll( async () => {
		await cleanupCliEnv( env );
	}, 60_000 );

	it(
		'saves a "Before import" checkpoint of the site first, and stops when it can’t save one',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createStoppedSite(
				env,
				'Checkpoint Import E2E Site',
				'import-checkpoint'
			);
			const backup = path.join( BACKUPS, 'local-backup.zip' );
			const marker = path.join( sitePath, 'wp-content', 'marker.txt' );
			const importedTheme = path.join( sitePath, 'wp-content', 'themes', 'mypet-theme' );
			fs.writeFileSync( marker, 'the user’s own file' );
			const checkpoints = async () => {
				const result = await runCli(
					[ 'checkpoint', 'list', '--path', sitePath, '--format', 'json' ],
					env
				);
				expect( result.code, result.stderr ).toBe( 0 );
				return JSON.parse( result.stdout ) as Array< { id: string; origin: { kind: string } } >;
			};

			// A store that can't be written stops the import before it changes the site.
			const siteId = String(
				readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath )?.id
			);
			const store = path.join( env.configDir, 'checkpoints', siteId );
			fs.mkdirSync( path.dirname( store ), { recursive: true } );
			fs.writeFileSync( store, '' );
			const refused = await runCli( [ 'import', backup, '--path', sitePath ], env );
			expect( refused.code ).not.toBe( 0 );
			expect( refused.stderr ).toContain( 'Couldn’t save a checkpoint of the site' );
			expect( fs.existsSync( importedTheme ) ).toBe( false );
			fs.rmSync( store );

			const imported = await runCli( [ 'import', backup, '--path', sitePath ], env );
			expect( imported.code, imported.stderr ).toBe( 0 );
			const [ beforeImport ] = await checkpoints();
			expect( beforeImport.origin ).toEqual( { kind: 'import' } );
			const restored = await runCli(
				[ 'checkpoint', 'restore', beforeImport.id, '--path', sitePath ],
				env
			);
			expect( restored.code, restored.stderr ).toBe( 0 );
			expect( fs.readFileSync( marker, 'utf8' ) ).toBe( 'the user’s own file' );
			expect( fs.existsSync( importedTheme ) ).toBe( false );
			expect( ( await wpLines( env, sitePath, 'option', 'get', 'blogname' ) ).at( -1 ) ).not.toBe(
				BACKUP_BLOGNAME
			);
		}
	);
	it(
		'imports a backup into a running site and restores it to running',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createStoppedSite(
				env,
				'Running Import E2E Site',
				'import-into-running-site'
			);
			const startResult = await runCli(
				[ 'site', 'start', '--path', sitePath, '--skip-browser', '--skip-log-details' ],
				env
			);
			expect( startResult.code, startResult.stderr ).toBe( 0 );
			expect( await isSiteRunningPerCliList( env, sitePath ) ).toBe( true );

			const result = await runCli(
				[ 'import', path.join( BACKUPS, 'local-backup.zip' ), '--path', sitePath ],
				env
			);
			expect( result.code, result.stderr ).toBe( 0 );

			// Importing into a running site stops it first, then restores the
			// running state after the import completes.
			expect( await isSiteRunningPerCliList( env, sitePath ) ).toBe( true );
			await assertImportedBackup( env, sitePath );
			await assertServesBackup( env, sitePath );
		}
	);
} );
