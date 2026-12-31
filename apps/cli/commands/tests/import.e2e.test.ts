/**
 * @vitest-environment node
 *
 * Real end-to-end tests for `studio import`: unlike import.test.ts (which
 * mocks the importer and config layer), this spawns the built CLI and imports
 * each supported minimal backup fixture into a real site, asserting the
 * imported theme and database on disk and through WP-CLI.
 *
 * The fixtures under test-fixtures/backups/ were generated from a demo Studio
 * site (blog name "MyPet") with a custom theme, so each test can prove the
 * site serves the backup's content rather than a fresh install — see
 * test-fixtures/backups/readme.md for their provenance and structure.
 *
 * Requires the CLI to be built first (`npm run cli:build`); the suite skips
 * itself otherwise. Tagged `e2e`, which the CLI E2E Tests job runs (see docs/testing.md).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as tar from 'tar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	runCli,
	setupCliEnv,
	waitForSiteResponse,
	type CliEnv,
} from '../site/tests/helpers/cli-e2e';

// Repo root is four levels up from apps/cli/commands/tests.
const FIXTURES_DIR = path.resolve(
	import.meta.dirname,
	'..',
	'..',
	'..',
	'..',
	'test-fixtures',
	'backups'
);
const FIXTURE_BLOGNAME = 'MyPet';

const BACKUP_FIXTURES = [
	{ format: 'Jetpack', file: 'jetpack-backup.tar.gz' },
	{ format: 'Local', file: 'local-backup.zip' },
	{ format: 'Playground', file: 'playground-backup.zip' },
	{ format: 'All-in-One WP Migration', file: 'aio-backup.wpress' },
] as const;

/**
 * `--no-start` leaves the site stopped — `studio import` works against it.
 */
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

async function wpLines( env: CliEnv, sitePath: string, ...args: string[] ): Promise< string[] > {
	const result = await runCli( [ 'wp', ...args, '--path', sitePath ], env );
	expect( result.code, result.stderr ).toBe( 0 );
	// PHP notices can precede the values on stdout, so callers assert against
	// lines rather than the whole buffer.
	return result.stdout
		.split( '\n' )
		.map( ( line ) => line.trim() )
		.filter( Boolean );
}

/**
 * The backup's database is the one WordPress reads (its blog name, active
 * theme, posts and pages), with its URLs rewritten to this site's and its
 * schema upgraded to the bundled WordPress.
 */
async function assertImportedContent( env: CliEnv, sitePath: string ): Promise< void > {
	const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath );
	const siteUrl = `http://localhost:${ String( site?.port ) }`;
	for ( const option of [ 'siteurl', 'home' ] ) {
		expect( ( await wpLines( env, sitePath, 'option', 'get', option ) ).at( -1 ) ).toBe( siteUrl );
	}
	expect( ( await wpLines( env, sitePath, 'option', 'get', 'blogname' ) ).at( -1 ) ).toBe(
		FIXTURE_BLOGNAME
	);
	expect( ( await wpLines( env, sitePath, 'option', 'get', 'stylesheet' ) ).at( -1 ) ).toBe(
		'mypet-theme'
	);
	expect(
		await wpLines( env, sitePath, 'post', 'list', '--post_type=post', '--field=post_title' )
	).toContain( 'Hello world!' );
	expect(
		await wpLines( env, sitePath, 'post', 'list', '--post_type=page', '--field=post_title' )
	).toEqual( expect.arrayContaining( [ 'Services', 'Contact' ] ) );
	const coreDbVersion = ( await wpLines( env, sitePath, 'core', 'version', '--extra' ) )
		.find( ( line ) => line.startsWith( 'Database revision:' ) )
		?.split( ':' )[ 1 ]
		.trim();
	expect( ( await wpLines( env, sitePath, 'option', 'get', 'db_version' ) ).at( -1 ) ).toBe(
		coreDbVersion
	);
}

/** The backup's wp-content and database landed on disk. */
function assertImportedSiteOnDisk( sitePath: string ): void {
	expect( fs.existsSync( path.join( sitePath, 'wp-content', 'themes', 'mypet-theme' ) ) ).toBe(
		true
	);
	const databasePath = path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
	expect( fs.existsSync( databasePath ) ).toBe( true );
	expect( fs.statSync( databasePath ).size ).toBeGreaterThan( 0 );
}

/** Started, the site serves the backup's front end. */
async function assertServesImportedSite( env: CliEnv, sitePath: string ): Promise< void > {
	const start = await runCli(
		[ 'site', 'start', '--path', sitePath, '--skip-browser', '--skip-log-details' ],
		env
	);
	expect( start.code, start.stderr ).toBe( 0 );

	const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath );
	const response = await waitForSiteResponse( `http://localhost:${ String( site?.port ) }/`, {
		expectedStatus: 200,
		timeoutMs: 60_000,
	} );
	expect( response.status ).toBe( 200 );
	expect( await response.text() ).toMatch(
		new RegExp( `<title>[^<]*${ FIXTURE_BLOGNAME }[^<]*</title>` )
	);
}

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio import', () => {
	let env: CliEnv | undefined;

	beforeAll( () => {
		env = setupCliEnv();
	} );

	afterAll( async () => {
		if ( ! env ) {
			return;
		}
		await cleanupCliEnv( env );
		env = undefined;
	}, 60_000 );

	for ( const { format, file } of BACKUP_FIXTURES ) {
		it(
			`imports a ${ format } backup into a stopped site`,
			{ tags: [ 'e2e' ], timeout: 240_000 },
			async () => {
				if ( ! env ) {
					throw new Error( 'CLI e2e env was not initialised' );
				}

				const sitePath = await createStoppedSite(
					env,
					`${ format } Import E2E Site`,
					`import-${ file.split( '.' )[ 0 ] }`
				);

				const result = await runCli(
					[ 'import', path.join( FIXTURES_DIR, file ), '--path', sitePath ],
					env
				);
				expect( result.code, result.stderr ).toBe( 0 );

				assertImportedSiteOnDisk( sitePath );
				await assertImportedContent( env, sitePath );
				await assertServesImportedSite( env, sitePath );
			}
		);
	}

	it(
		'switches to the table prefix of an imported database',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			const source = await createStoppedSite( env, 'Prefix Source', 'prefix-source' );
			const target = await createStoppedSite( env, 'Prefix Import', 'prefix-target' );
			const prefixed = path.join( env.root, 'prefixed.sql' );
			const original = path.join( env.root, 'original.sql' );
			const plugin = path.join( env.root, 'plugin.sql' );
			const exported = await runCli(
				[ 'export', original, '--mode', 'db', '--path', source ],
				env
			);
			expect( exported.code, exported.stderr ).toBe( 0 );
			// Some tools write each table's DROP and CREATE on one line.
			fs.writeFileSync(
				prefixed,
				fs
					.readFileSync( original, 'utf8' )
					.replace( /wp_/g, 'custom_' )
					.replace( /;\s*CREATE TABLE/g, '; CREATE TABLE' )
			);
			fs.writeFileSync( plugin, 'CREATE TABLE `my_options` (`id` int);\n' );

			const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === target );
			for ( const file of [ prefixed, plugin ] ) {
				const imported = await runCli( [ 'import', file, '--path', target ], env );
				expect( imported.code, imported.stderr ).toBe( 0 );
				expect( ( await wpLines( env, target, 'config', 'get', 'table_prefix' ) ).at( -1 ) ).toBe(
					'custom_'
				);
				expect( ( await wpLines( env, target, 'option', 'get', 'blogname' ) ).at( -1 ) ).toBe(
					'Prefix Source'
				);
				expect( ( await wpLines( env, target, 'option', 'get', 'siteurl' ) ).at( -1 ) ).toBe(
					`http://localhost:${ String( site?.port ) }`
				);
			}
		}
	);

	it(
		'rewrites home links and WordPress subdirectory assets when importing a database',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			const source = await createStoppedSite( env, 'Subdirectory Source', 'subdirectory-source' );
			const target = await createStoppedSite( env, 'Subdirectory Import', 'subdirectory-target' );
			const backup = path.join( env.root, 'subdirectory.sql' );
			const home = 'https://origin.test';
			const external = '<a href="https://origin.test.example/about/">External</a>';
			const escape = ( value: string ) => value.replace( /\//g, '\\/' );
			const links = ( base: string, core: string ) =>
				[
					`<a href="${ base }/about/">About</a>`,
					`<a href="${ base }/welcome/">Welcome</a>`,
					`<img src="${ core }/wp-content/picture.png" alt="">`,
					// Escaped and encoded URLs, as stored in block JSON and query strings.
					`{"url":"${ escape( core ) }/wp-content/block.png"}`,
					`<a href="/go?to=${ encodeURIComponent( core ) }%2Fwp-content%2Fa.png">Encoded</a>`,
					// Bare URLs next to punctuation.
					`url(${ base }) "${ base }" ${ base },`,
					external,
				].join( ' ' );
			await wpLines(
				env,
				source,
				'post',
				'create',
				'--post_title=Subdirectory URL Fixture',
				'--post_status=publish',
				`--post_content=${ links( home, `${ home }/w` ) }`
			);
			await wpLines( env, source, 'option', 'update', 'home', home );
			await wpLines( env, source, 'option', 'update', 'siteurl', `http://origin.test/w` );

			const exported = await runCli( [ 'export', backup, '--mode', 'db', '--path', source ], env );
			expect( exported.code, exported.stderr ).toBe( 0 );
			const imported = await runCli( [ 'import', backup, '--path', target ], env );
			expect( imported.code, imported.stderr ).toBe( 0 );

			const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === target );
			expect( site ).toBeDefined();
			const local = `http://localhost:${ String( site?.port ) }`;
			const rows = await wpLines(
				env,
				target,
				'post',
				'list',
				'--name=subdirectory-url-fixture',
				'--fields=post_content',
				'--format=json'
			);
			expect( JSON.parse( rows.at( -1 ) ?? '[]' ) ).toEqual( [
				{ post_content: links( local, local ) },
			] );
			for ( const option of [ 'siteurl', 'home' ] ) {
				expect( ( await wpLines( env, target, 'option', 'get', option ) ).at( -1 ) ).toBe( local );
			}
		}
	);

	it(
		'rewrites both addresses when home and siteurl differ only by protocol and www',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			const source = await createStoppedSite( env, 'Www Source', 'www-source' );
			const target = await createStoppedSite( env, 'Www Import', 'www-target' );
			const backup = path.join( env.root, 'www.sql' );
			const links = ( first: string, second: string ) =>
				`<a href="${ first }/about/">About</a> <a href="${ second }/contact/">Contact</a>`;
			await wpLines(
				env,
				source,
				'post',
				'create',
				'--post_title=Www URL Fixture',
				'--post_status=publish',
				`--post_content=${ links( 'https://origin.test', 'http://www.origin.test' ) }`
			);
			await wpLines( env, source, 'option', 'update', 'home', 'https://www.origin.test' );
			await wpLines( env, source, 'option', 'update', 'siteurl', 'http://origin.test' );

			const exported = await runCli( [ 'export', backup, '--mode', 'db', '--path', source ], env );
			expect( exported.code, exported.stderr ).toBe( 0 );
			const imported = await runCli( [ 'import', backup, '--path', target ], env );
			expect( imported.code, imported.stderr ).toBe( 0 );

			const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === target );
			expect( site ).toBeDefined();
			const local = `http://localhost:${ String( site?.port ) }`;
			const rows = await wpLines(
				env,
				target,
				'post',
				'list',
				'--name=www-url-fixture',
				'--fields=post_content',
				'--format=json'
			);
			expect( JSON.parse( rows.at( -1 ) ?? '[]' ) ).toEqual( [
				{ post_content: links( local, local ) },
			] );
			for ( const option of [ 'siteurl', 'home' ] ) {
				expect( ( await wpLines( env, target, 'option', 'get', option ) ).at( -1 ) ).toBe( local );
			}
		}
	);

	it(
		'imports a backup over a Playground site with a randomized database path',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			const sitePath = await createStoppedSite(
				env,
				'Randomized Database Import E2E Site',
				'import-randomized-database'
			);

			for ( const file of [ 'playground-randomized-database.zip', 'jetpack-backup.tar.gz' ] ) {
				const result = await runCli(
					[ 'import', path.join( FIXTURES_DIR, file ), '--path', sitePath ],
					env
				);
				expect( result.code, result.stderr ).toBe( 0 );
			}

			expect(
				fs.existsSync( path.join( sitePath, 'wp-content', 'database', 'db-path.php' ) )
			).toBe( false );
			assertImportedSiteOnDisk( sitePath );
			await assertImportedContent( env, sitePath );
		}
	);

	it(
		'saves a "Before import" checkpoint of the site first, and stops when it can’t save one',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}
			const cliEnv = env;
			const sitePath = await createStoppedSite(
				cliEnv,
				'Checkpoint Import E2E Site',
				'import-checkpoint'
			);
			const backup = path.join( FIXTURES_DIR, 'local-backup.zip' );
			const marker = path.join( sitePath, 'wp-content', 'marker.txt' );
			const importedTheme = path.join( sitePath, 'wp-content', 'themes', 'mypet-theme' );
			fs.writeFileSync( marker, 'the user’s own file' );
			const checkpoints = async () => {
				const result = await runCli(
					[ 'checkpoint', 'list', '--path', sitePath, '--format', 'json' ],
					cliEnv
				);
				expect( result.code, result.stderr ).toBe( 0 );
				return JSON.parse( result.stdout ) as Array< { id: string; origin: { kind: string } } >;
			};

			// A store that can't be written stops the import before it changes the site.
			const siteId = String(
				readConfigFile( cliEnv ).sites.find( ( entry ) => entry.path === sitePath )?.id
			);
			const store = path.join( cliEnv.configDir, 'checkpoints', siteId );
			fs.mkdirSync( path.dirname( store ), { recursive: true } );
			fs.writeFileSync( store, '' );
			const refused = await runCli( [ 'import', backup, '--path', sitePath ], cliEnv );
			expect( refused.code ).not.toBe( 0 );
			expect( refused.stderr ).toContain( 'Couldn’t save a checkpoint of the site' );
			expect( fs.existsSync( importedTheme ) ).toBe( false );
			fs.rmSync( store );

			const imported = await runCli( [ 'import', backup, '--path', sitePath ], cliEnv );
			expect( imported.code, imported.stderr ).toBe( 0 );
			const [ beforeImport ] = await checkpoints();
			expect( beforeImport.origin ).toEqual( { kind: 'import' } );
			const restored = await runCli(
				[ 'checkpoint', 'restore', beforeImport.id, '--path', sitePath ],
				cliEnv
			);
			expect( restored.code, restored.stderr ).toBe( 0 );
			expect( fs.readFileSync( marker, 'utf8' ) ).toBe( 'the user’s own file' );
			expect( fs.existsSync( importedTheme ) ).toBe( false );
			expect(
				( await wpLines( cliEnv, sitePath, 'option', 'get', 'blogname' ) ).at( -1 )
			).not.toBe( FIXTURE_BLOGNAME );
		}
	);

	it(
		'imports a Jetpack tar that contains macOS AppleDouble and __MACOSX metadata',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			const extracted = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-appledouble-' ) );
			try {
				await tar.extract( {
					file: path.join( FIXTURES_DIR, 'jetpack-backup.tar.gz' ),
					cwd: extracted,
				} );
				const sqlFiles = fs
					.readdirSync( path.join( extracted, 'sql' ) )
					.filter( ( name ) => name.endsWith( '.sql' ) );
				expect( sqlFiles.length ).toBeGreaterThan( 0 );
				for ( const sqlFile of sqlFiles ) {
					fs.writeFileSync(
						path.join( extracted, 'sql', `._${ sqlFile }` ),
						Buffer.from( [ 0x00, 0x05, 0x16, 0x07, 0x41, 0x70, 0x70, 0x6c ] )
					);
				}
				fs.writeFileSync(
					path.join( extracted, 'wp-content', 'uploads', '._mypet-import-marker.txt' ),
					'appledouble'
				);
				fs.mkdirSync( path.join( extracted, '__MACOSX', 'sql' ), { recursive: true } );
				fs.writeFileSync(
					path.join( extracted, '__MACOSX', 'sql', `._${ sqlFiles[ 0 ] }` ),
					'macosx'
				);

				const archive = path.join( env.root, 'jetpack-appledouble.tar.gz' );
				await tar.create(
					{ file: archive, cwd: extracted, gzip: true },
					fs.readdirSync( extracted )
				);

				const sitePath = await createStoppedSite(
					env,
					'AppleDouble Import E2E Site',
					'import-appledouble'
				);
				const result = await runCli( [ 'import', archive, '--path', sitePath ], env );
				expect( result.code, result.stderr ).toBe( 0 );
				assertImportedSiteOnDisk( sitePath );
				await assertImportedContent( env, sitePath );
				expect(
					fs.existsSync(
						path.join( sitePath, 'wp-content', 'uploads', '._mypet-import-marker.txt' )
					)
				).toBe( false );
			} finally {
				fs.rmSync( extracted, { recursive: true, force: true } );
			}
		}
	);

	it(
		'leaves a Before import checkpoint that restores files and database after a failed import',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

			const sitePath = await createStoppedSite(
				env,
				'Failed Import Recovery E2E Site',
				'import-failed-recovery'
			);
			const marker = path.join( sitePath, 'wp-content', 'marker.txt' );
			fs.writeFileSync( marker, 'the user’s own file' );
			const originalBlogname = ( await wpLines( env, sitePath, 'option', 'get', 'blogname' ) ).at(
				-1
			);

			const backupRoot = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-bad-backup-' ) );
			try {
				fs.mkdirSync( path.join( backupRoot, 'sql' ), { recursive: true } );
				fs.mkdirSync( path.join( backupRoot, 'wp-content', 'themes', 'broken-theme' ), {
					recursive: true,
				} );
				fs.writeFileSync(
					path.join( backupRoot, 'sql', 'db.sql' ),
					'THIS IS NOT VALID SQL AND SHOULD FAIL THE IMPORT;\n'
				);
				fs.writeFileSync(
					path.join( backupRoot, 'wp-content', 'themes', 'broken-theme', 'style.css' ),
					'/* Theme Name: Broken */\n'
				);
				const archive = path.join( env.root, 'broken-backup.tar' );
				await tar.create( { file: archive, cwd: backupRoot }, [ 'sql', 'wp-content' ] );

				const failed = await runCli( [ 'import', archive, '--path', sitePath ], env );
				expect( failed.code ).not.toBe( 0 );
				expect( failed.stderr ).toContain( 'Database import failed' );
				expect( failed.stderr ).toContain(
					'Restore the Before import checkpoint to recover its files and database.'
				);

				const listed = await runCli(
					[ 'checkpoint', 'list', '--path', sitePath, '--format', 'json' ],
					env
				);
				expect( listed.code, listed.stderr ).toBe( 0 );
				const checkpoints = JSON.parse( listed.stdout ) as Array< {
					id: string;
					origin: { kind: string };
				} >;
				const beforeImport = checkpoints.find(
					( checkpoint ) => checkpoint.origin.kind === 'import'
				);
				expect( beforeImport ).toBeDefined();
				if ( ! beforeImport ) {
					throw new Error( 'Before import checkpoint was not saved' );
				}

				const restored = await runCli(
					[ 'checkpoint', 'restore', beforeImport.id, '--path', sitePath ],
					env
				);
				expect( restored.code, restored.stderr ).toBe( 0 );
				expect( fs.readFileSync( marker, 'utf8' ) ).toBe( 'the user’s own file' );
				expect(
					fs.existsSync( path.join( sitePath, 'wp-content', 'themes', 'broken-theme' ) )
				).toBe( false );
				expect( ( await wpLines( env, sitePath, 'option', 'get', 'blogname' ) ).at( -1 ) ).toBe(
					originalBlogname
				);
			} finally {
				fs.rmSync( backupRoot, { recursive: true, force: true } );
			}
		}
	);

	it(
		'imports a backup into a running site and restores it to running',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			if ( ! env ) {
				throw new Error( 'CLI e2e env was not initialised' );
			}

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
				[ 'import', path.join( FIXTURES_DIR, 'local-backup.zip' ), '--path', sitePath ],
				env
			);
			expect( result.code, result.stderr ).toBe( 0 );

			// Importing into a running site stops it first, then restores the
			// running state after the import completes.
			expect( await isSiteRunningPerCliList( env, sitePath ) ).toBe( true );
			assertImportedSiteOnDisk( sitePath );
			await assertImportedContent( env, sitePath );
			await assertServesImportedSite( env, sitePath );
		}
	);
} );
