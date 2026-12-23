/**
 * @vitest-environment node
 *
 * `studio export-static` exports a site that has its own copy of Simply Static installed, with
 * settings of its own, through Studio's bundled copy.
 *
 * Needs the CLI built first (skips otherwise). Tagged `e2e`:
 * `npm test -- --tagsFilter='e2e'`.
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

const SIMPLY_STATIC_ZIP = path.resolve(
	import.meta.dirname,
	'../../../../wp-files/simply-static.zip'
);

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: export-static', () => {
	let env: CliEnv | undefined;
	let sitePath = '';

	async function cli( ...args: string[] ) {
		const result = await runCli( args, env! );
		expect( result.code, result.stderr ).toBe( 0 );
		return result;
	}

	beforeAll( async () => {
		env = setupCliEnv();
		sitePath = path.join( env.sitesDir, 'export-static-e2e-site' );
		await cli(
			'site',
			'create',
			'--name',
			'Export Static E2E Site',
			'--path',
			sitePath,
			'--wp',
			'latest',
			'--skip-browser',
			'--skip-log-details'
		);
	}, 300_000 );

	afterAll( async () => {
		if ( ! env ) {
			return;
		}
		await runCli( [ 'site', 'stop', '--all' ], env );
		cleanupCliEnv( env );
		env = undefined;
	}, 60_000 );

	it(
		"exports a site with Simply Static installed, ignoring the site's own settings",
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			await cli( 'wp', '--path', sitePath, 'plugin', 'install', SIMPLY_STATIC_ZIP, '--activate' );
			await cli(
				'wp',
				'--path',
				sitePath,
				'option',
				'update',
				'simply-static',
				'{"origin_url":"https://example.org","delivery_method":"zip"}',
				'--format=json'
			);

			const outputDir = path.join( env!.root, 'output' );
			await cli( 'export-static', outputDir, '--path', sitePath );

			const home = fs.readFileSync( path.join( outputDir, 'index.html' ), 'utf8' );
			expect( home.match( /https?:\/\/(localhost|example\.org)[^"' ]*/g ) ).toBeNull();
			expect( fs.existsSync( path.join( outputDir, 'wp-content', 'themes' ) ) ).toBe( true );
		}
	);

	it(
		'uses the base URL only where a full URL is needed, so pages work at another address',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const muPlugins = path.join( sitePath, 'wp-content', 'mu-plugins' );
			fs.mkdirSync( muPlugins, { recursive: true } );
			fs.writeFileSync(
				path.join( muPlugins, 'social-tags.php' ),
				`<?php add_action( 'wp_head', function () {
					echo '<meta property="og:url" content="' . home_url( '/' ) . '">';
				} );`
			);

			const baseUrl = 'https://my-site.example';
			const outputDir = path.join( env!.root, 'base-url-output' );
			await cli( 'export-static', outputDir, '--path', sitePath, '--base-url', baseUrl );
			const read = ( file: string ) => fs.readFileSync( path.join( outputDir, file ), 'utf8' );

			for ( const page of [ 'index.html', '404.html' ] ) {
				const html = read( page );
				expect( html ).toContain( `<meta property="og:url" content="${ baseUrl }/">` );
				expect( html ).toMatch( /url\(["']?\/wp-content\/themes\/[^)]+\.woff2/ );
				expect( html.replace( /<meta property="og:[^>]*>/g, '' ) ).not.toContain(
					'my-site.example'
				);
			}
			expect( read( 'feed/index.xml' ) ).toContain( `<link>${ baseUrl }/</link>` );
			expect( read( 'wp-sitemap.xml' ) ).toContain(
				`<loc>${ baseUrl }/wp-sitemap-posts-page-1.xml`
			);
		}
	);

	it(
		'exports the assets of a symlinked theme',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const themes = path.join( sitePath, 'wp-content', 'themes' );
			const theme = path.join( env!.root, 'linked-theme' );
			const active = await cli(
				'wp',
				'--path',
				sitePath,
				'theme',
				'list',
				'--status=active',
				'--field=name'
			);
			fs.cpSync( path.join( themes, active.stdout.trim() ), theme, { recursive: true } );
			fs.symlinkSync( theme, path.join( themes, 'linked-theme' ), 'junction' );
			await cli( 'wp', '--path', sitePath, 'theme', 'activate', 'linked-theme' );

			const outputDir = path.join( env!.root, 'symlink-output' );
			const { stderr } = await cli( 'export-static', outputDir, '--path', sitePath );

			expect( stderr ).not.toContain( 'could not be exported' );
			const home = fs.readFileSync( path.join( outputDir, 'index.html' ), 'utf8' );
			const assets = home.match( /\/wp-content\/themes\/linked-theme\/[\w./-]+\.\w+/g ) ?? [];
			expect( assets.length ).toBeGreaterThan( 0 );
			expect(
				assets.filter( ( asset ) => ! fs.existsSync( path.join( outputDir, asset ) ) )
			).toEqual( [] );
		}
	);
} );
