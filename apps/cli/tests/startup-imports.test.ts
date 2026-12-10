// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { updateConfig } from '@studio/common/lib/config/store';
import { getConfiguredPhpBinaryPackageId } from '@studio/common/lib/php-binary-metadata';
import { build, mergeConfig, type Plugin } from 'vite';
import { expect, it, vi } from 'vitest';
import { baseConfig } from '../vite.config.base';

it(
	'runs WP-CLI without loading the logger, Sentry, provider catalogs or email reader',
	{ timeout: 0 },
	async () => {
		const root = path.resolve( import.meta.dirname, '..' );
		const dist = path.join( root, 'dist' );
		await mkdir( dist, { recursive: true } );
		const fixture = await mkdtemp( path.join( dist, 'wp-startup-test-' ) );
		try {
			const outDir = path.join( fixture, 'cli' );
			const heavyChunks = new Set< string >();
			await build(
				mergeConfig( baseConfig, {
					configFile: false,
					root,
					logLevel: 'silent',
					build: { outDir },
					plugins: [
						{
							name: 'identify-heavy-chunks',
							generateBundle( _options, bundle ) {
								for ( const chunk of Object.values( bundle ) ) {
									if (
										chunk.type === 'chunk' &&
										chunk.moduleIds.some( ( id ) =>
											/\/(?:apps\/cli\/logger\.ts$|@sentry\/|@opentelemetry\/|@earendil-works\/pi-ai\/|packages\/providers\/(?:services\.ts$|registry\.ts$)|node_modules\/wpcom\/|postal-mime\/)/.test(
												id.replace( /\\/g, '/' )
											)
										)
									) {
										heavyChunks.add( chunk.fileName );
									}
								}
							},
						},
					] satisfies Plugin[],
					define: { __ENABLE_CLI_TELEMETRY__: true, __IS_PACKAGED_FOR_NPM__: true },
				} )
			);

			const config = path.join( fixture, 'config' );
			const site = path.join( fixture, 'site' );
			const phpDir = path.join(
				config,
				'php-bin',
				getConfiguredPhpBinaryPackageId( DEFAULT_PHP_VERSION ) ?? DEFAULT_PHP_VERSION
			);
			await mkdir( phpDir, { recursive: true } );
			await mkdir( site );
			vi.stubEnv( 'DEV_CONFIG_DIR', config );
			await updateConfig( ( { sites, cli } ) => {
				sites.push( {
					id: 'test-site',
					name: 'Test',
					path: site,
					port: 8881,
					url: 'http://localhost:8881',
					phpVersion: DEFAULT_PHP_VERSION,
				} );
				cli.updateCheck = { lastChecked: Date.now(), latestVersion: '0.0.0' };
			} );
			const php = path.join( phpDir, process.platform === 'win32' ? 'php.exe' : 'php' );
			await writeFile( php, '' );

			const hook = path.join( fixture, 'hook.mjs' );
			await writeFile(
				hook,
				`
			import { registerHooks, syncBuiltinESMExports } from 'node:module';
			import childProcess from 'node:child_process';
			const spawn = childProcess.spawn;
			childProcess.spawn = ( file, args, options ) => file === ${ JSON.stringify( php ) }
				? spawn( process.execPath, [ '-e', 'console.log("WP-CLI fixture")' ], options )
				: spawn( file, args, options );
			syncBuiltinESMExports();
			const loaded = new Set();
			registerHooks( { load( url, context, next ) {
				if ( url.startsWith( ${ JSON.stringify( pathToFileURL( outDir + path.sep ).href ) } ) ) {
					loaded.add( url.split( '/' ).at( -1 ) );
				}
				return next( url, context );
			} } );
			process.on( 'exit', () => console.error( JSON.stringify( [ ...loaded ] ) ) );
		`
			);
			const { stdout, stderr } = await promisify( execFile )(
				process.execPath,
				[
					'--import',
					pathToFileURL( hook ).href,
					path.join( outDir, 'main.mjs' ),
					'wp',
					`--path=${ site }`,
					'cli',
					'version',
				],
				{
					env: { ...process.env, DEV_CONFIG_DIR: config, NODE_OPTIONS: '', NODE_ENV: 'test' },
				}
			);
			expect( stdout ).toContain( 'WP-CLI fixture' );
			const loaded: string[] = JSON.parse( stderr.trim().split( '\n' ).at( -1 )! );
			expect( heavyChunks.size ).toBeGreaterThan( 0 );
			expect( loaded.filter( ( chunk ) => heavyChunks.has( chunk ) ) ).toEqual( [] );
		} finally {
			vi.unstubAllEnvs();
			await rm( fixture, { recursive: true, force: true, maxRetries: 5 } );
		}
	}
);
