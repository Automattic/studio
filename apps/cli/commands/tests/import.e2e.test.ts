/**
 * @vitest-environment node
 *
 * Real end-to-end tests for `studio import`: unlike import.test.ts (which
 * mocks the importer and config layer), this spawns the built CLI and imports
 * backups into real, stopped sites. import-running-site.e2e.test.ts imports the
 * Local backup, and import-database.e2e.test.ts databases on their own: the
 * files run in parallel.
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
	runCli,
	setupCliEnv,
	type CliEnv,
} from '../site/tests/helpers/cli-e2e';
import { assertImportedBackup, BACKUPS, createStoppedSite } from './helpers/import-e2e';

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio import', () => {
	let env: CliEnv;

	beforeAll( () => {
		env = setupCliEnv();
	} );

	afterAll( async () => {
		await cleanupCliEnv( env );
	}, 60_000 );

	it.each( [
		[ 'Playground', 'playground-backup.zip' ],
		[ 'All-in-One WP Migration', 'aio-backup.wpress' ],
	] )(
		'imports a %s backup into a stopped site',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async ( format, file ) => {
			const sitePath = await createStoppedSite(
				env,
				`${ format } Import E2E Site`,
				`import-${ file.split( '.' )[ 0 ] }`
			);

			const result = await runCli(
				[ 'import', path.join( BACKUPS, file ), '--path', sitePath ],
				env
			);
			expect( result.code, result.stderr ).toBe( 0 );

			await assertImportedBackup( env, sitePath );
		}
	);

	it(
		'imports a Jetpack backup over a Playground site with a randomized database path',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createStoppedSite(
				env,
				'Randomized Database Import E2E Site',
				'import-randomized-database'
			);

			for ( const file of [ 'playground-randomized-database.zip', 'jetpack-backup.tar.gz' ] ) {
				const result = await runCli(
					[ 'import', path.join( BACKUPS, file ), '--path', sitePath ],
					env
				);
				expect( result.code, result.stderr ).toBe( 0 );
			}

			expect(
				fs.existsSync( path.join( sitePath, 'wp-content', 'database', 'db-path.php' ) )
			).toBe( false );
			await assertImportedBackup( env, sitePath );
		}
	);
} );
