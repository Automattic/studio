import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { runWarmEval } from 'cli/lib/warm-wp-cli';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// A real WordPress install, on Twenty Twenty-Five, when one is given.
const WORDPRESS = process.env.STUDIO_TEST_WORDPRESS;

describe.runIf( WORDPRESS && process.platform !== 'win32' )(
	'wp eval on a WordPress loaded once',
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
		const warm = ( code: string ) => runWarmEval( site, [], code );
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
			// What a failure prints, and its exit code, as `wp eval` gives them.
			const failing = 'fwrite( STDERR, "refused" ); exit( 3 );';
			expect( await warm( failing ) ).toEqual( await oneShot( 'eval', failing ) );
			// Loaded once, a read is a fork: far faster than a WP-CLI process.
			const started = Date.now();
			await warm( 'echo 1;' );
			expect( Date.now() - started ).toBeLessThan( 500 );
		}, 180000 );
	}
);
