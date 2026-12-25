import fs from 'fs';
import path from 'path';
import { expect } from 'vitest';
import {
	readConfigFile,
	runCli,
	waitForSiteResponse,
	type CliEnv,
} from '../../site/tests/helpers/cli-e2e';

/**
 * Backups generated from a demo Studio site (blog name "MyPet") with a custom theme, so each test
 * can prove the site has the backup's content rather than a fresh install's. See
 * test-fixtures/backups/readme.md for their provenance and structure.
 */
export const BACKUPS = path.resolve( import.meta.dirname, '../../../../../test-fixtures/backups' );
export const BACKUP_BLOGNAME = 'MyPet';

/**
 * `--no-start` leaves the site stopped — `studio import` works against it.
 */
export async function createStoppedSite(
	env: CliEnv,
	name: string,
	dirName: string
): Promise< string > {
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

export async function wpLines(
	env: CliEnv,
	sitePath: string,
	...args: string[]
): Promise< string[] > {
	const result = await runCli( [ 'wp', ...args, '--path', sitePath ], env );
	expect( result.code, result.stderr ).toBe( 0 );
	// PHP notices can precede the values on stdout, so callers assert against
	// lines rather than the whole buffer.
	return result.stdout
		.split( '\n' )
		.map( ( line ) => line.trim() )
		.filter( Boolean );
}

/** Reads all the options in one WP-CLI run, since each run starts PHP and WordPress. */
export async function wpOptions(
	env: CliEnv,
	sitePath: string
): Promise< Record< string, string > > {
	const lines = await wpLines(
		env,
		sitePath,
		'option',
		'list',
		'--fields=option_name,option_value',
		'--format=json'
	);
	const options = JSON.parse( lines.at( -1 ) ?? '[]' ) as Array< {
		option_name: string;
		option_value: string;
	} >;
	return Object.fromEntries(
		options.map( ( { option_name, option_value } ) => [ option_name, option_value ] )
	);
}

/** The address the CLI serves the site at. */
export function localUrl( env: CliEnv, sitePath: string ): string {
	const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath );
	expect( site ).toBeDefined();
	return `http://localhost:${ String( site?.port ) }`;
}

/**
 * The backup's wp-content and database landed on disk, and that database is the one WordPress
 * reads (its blog name, active theme, posts and pages), with its URLs rewritten to this site's and
 * its schema upgraded to the bundled WordPress.
 */
export async function assertImportedBackup( env: CliEnv, sitePath: string ): Promise< void > {
	expect( fs.existsSync( path.join( sitePath, 'wp-content', 'themes', 'mypet-theme' ) ) ).toBe(
		true
	);
	expect( fs.existsSync( path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' ) ) ).toBe(
		true
	);
	const coreDbVersion = ( await wpLines( env, sitePath, 'core', 'version', '--extra' ) )
		.find( ( line ) => line.startsWith( 'Database revision:' ) )
		?.split( ':' )[ 1 ]
		.trim();
	const url = localUrl( env, sitePath );
	expect( await wpOptions( env, sitePath ) ).toMatchObject( {
		siteurl: url,
		home: url,
		blogname: BACKUP_BLOGNAME,
		stylesheet: 'mypet-theme',
		db_version: coreDbVersion,
	} );
	expect(
		await wpLines( env, sitePath, 'post', 'list', '--post_type=post,page', '--field=post_title' )
	).toEqual( expect.arrayContaining( [ 'Hello world!', 'Services', 'Contact' ] ) );
}

/** The site serves the backup's front end. */
export async function assertServesBackup( env: CliEnv, sitePath: string ): Promise< void > {
	const response = await waitForSiteResponse( `${ localUrl( env, sitePath ) }/`, {
		expectedStatus: 200,
		timeoutMs: 60_000,
	} );
	expect( response.status ).toBe( 200 );
	expect( await response.text() ).toMatch(
		new RegExp( `<title>[^<]*${ BACKUP_BLOGNAME }[^<]*</title>` )
	);
}
