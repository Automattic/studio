/**
 * @vitest-environment node
 *
 * Real end-to-end tests for `studio import` with a database on its own: the
 * table prefix and the URLs of the site it came from become this site's.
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
import { createStoppedSite, localUrl, wpLines, wpOptions } from './helpers/import-e2e';

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio import of a database', () => {
	let env: CliEnv;
	// The databases the tests import are exports of this site.
	let source: string;

	beforeAll( async () => {
		env = setupCliEnv();
		source = await createStoppedSite( env, 'Import Source', 'import-source' );
	}, 120_000 );

	afterAll( async () => {
		await cleanupCliEnv( env );
	}, 60_000 );

	it(
		'switches to the table prefix of an imported database',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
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

			const local = localUrl( env, target );
			for ( const file of [ prefixed, plugin ] ) {
				const imported = await runCli( [ 'import', file, '--path', target ], env );
				expect( imported.code, imported.stderr ).toBe( 0 );
				expect( ( await wpLines( env, target, 'config', 'get', 'table_prefix' ) ).at( -1 ) ).toBe(
					'custom_'
				);
				expect( await wpOptions( env, target ) ).toMatchObject( {
					blogname: 'Import Source',
					siteurl: local,
				} );
			}
		}
	);

	it(
		'rewrites home links and WordPress subdirectory assets when importing a database',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
			const target = await createStoppedSite( env, 'Subdirectory Import', 'subdirectory-target' );
			const backup = path.join( env.root, 'subdirectory.sql' );
			const home = 'https://origin.test';
			const external = '<a href="https://origin.test.example/about/">External</a>';
			const escape = ( value: string ) => value.split( '/' ).join( '\\/' );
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

			const local = localUrl( env, target );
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
			expect( await wpOptions( env, target ) ).toMatchObject( { siteurl: local, home: local } );
		}
	);

	it(
		'rewrites both addresses when home and siteurl differ only by protocol and www',
		{ tags: [ 'e2e' ], timeout: 240_000 },
		async () => {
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

			const local = localUrl( env, target );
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
			expect( await wpOptions( env, target ) ).toMatchObject( { siteurl: local, home: local } );
		}
	);
} );
