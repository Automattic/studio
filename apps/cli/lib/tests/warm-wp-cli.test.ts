import { appendFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { runWarmWpCli } from 'cli/lib/warm-wp-cli';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// A real WordPress install, on Twenty Twenty-Five, when one is given.
const WORDPRESS = process.env.STUDIO_TEST_WORDPRESS;

describe.runIf( WORDPRESS && process.platform !== 'win32' )(
	'WP-CLI on a WordPress loaded once',
	() => {
		let site: ConfigSite;
		const oneShot = async ( ...args: string[] ) => {
			await using command = await runWpCliCommand( site, args );
			return {
				exitCode: await command.response.exitCode,
				stdout: await command.response.stdoutText,
				stderr: await command.response.stderrText,
			};
		};
		const warm = ( code: string ) => runWarmWpCli( site, [], [ 'eval', code ] );
		beforeAll( () => {
			const root = mkdtempSync( path.join( os.tmpdir(), 'warm-wp-cli-' ) );
			cpSync( WORDPRESS!, root, { recursive: true } );
			site = { id: 'warm', name: 'Warm', path: root, port: 8881, phpVersion: '8.3' } as ConfigSite;
		}, 180000 );
		afterAll( () => rmSync( site.path, { recursive: true, force: true } ) );

		it( 'reads the site as a new WP-CLI process does, after any change to it', async () => {
			expect( ( await warm( 'echo get_option( "blogname" );' ) )?.stdout ).toBe( 'Fixture' );
			// A change from another process, and a change of the theme's code.
			await oneShot( 'option', 'update', 'blogname', 'Changed' );
			expect( ( await warm( 'echo get_option( "blogname" );' ) )?.stdout ).toBe( 'Changed' );
			appendFileSync(
				path.join( site.path, 'wp-content/themes/twentytwentyfive/functions.php' ),
				'\nfunction studio_warm_test() { return "edited"; }\n'
			);
			expect( ( await warm( 'echo studio_warm_test();' ) )?.stdout ).toBe( 'edited' );
			// Its own change, then a request side by side with others.
			await warm( 'update_option( "blogname", "Saved" );' );
			const reads = await Promise.all(
				Array.from( { length: 4 }, () => warm( 'echo get_option( "blogname" );' ) )
			);
			expect( reads.map( ( read ) => read?.stdout ) ).toEqual( Array( 4 ).fill( 'Saved' ) );
			// A plugin another process activates, which the site then loads.
			writeFileSync(
				path.join( site.path, 'wp-content/plugins/studio-warm-test.php' ),
				'<?php\n/* Plugin Name: Warm Test */\nfunction studio_warm_plugin() { return "loaded"; }\n'
			);
			await oneShot( 'plugin', 'activate', 'studio-warm-test' );
			expect( ( await warm( 'echo studio_warm_plugin();' ) )?.stdout ).toBe( 'loaded' );
			// Any command run after WordPress loads, as a WP-CLI process gives it,
			// and one WP-CLI runs before, left to a process.
			const command = [ 'option', 'get', 'blogname', '--format=json' ];
			expect( await runWarmWpCli( site, [], command ) ).toEqual( await oneShot( ...command ) );
			expect( await runWarmWpCli( site, [], [ 'core', 'version' ] ) ).toBeUndefined();
			// What a failure prints, and its exit code, as `wp eval` gives them.
			const failing = 'fwrite( STDERR, "refused" ); exit( 3 );';
			expect( await warm( failing ) ).toEqual( await oneShot( 'eval', failing ) );
			// A saved post leaves the WordPress loaded, past the first, whose save
			// marks the site no longer fresh: the next command is a child of the
			// same process.
			const save = 'wp_insert_post( [ "post_title" => "Saved", "post_status" => "publish" ] );';
			await warm( save );
			const parent = ( await warm( 'echo posix_getppid();' ) )?.stdout;
			await warm( save );
			expect( ( await warm( 'echo posix_getppid();' ) )?.stdout ).toBe( parent );
			expect( ( await warm( 'echo count( get_posts( [ "title" => "Saved" ] ) );' ) )?.stdout ).toBe(
				'2'
			);
		}, 180000 );
	}
);
