// @vitest-environment node
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build, mergeConfig } from 'vite';
import { expect, it } from 'vitest';
import { baseConfig } from '../vite.config.base';

it( 'exits through the CLI entry without waiting for any launch stat response', async () => {
	const root = path.resolve( import.meta.dirname, '..' );
	// Keep the bundle under the workspace so its external npm dependencies resolve normally.
	const dist = path.join( root, 'dist' );
	await mkdir( dist, { recursive: true } );
	const fixture = await mkdtemp( path.join( dist, 'launch-stats-test-' ) );
	const requests: unknown[] = [];
	const responses: ServerResponse[] = [];
	const groups = [
		'studio-cli-lch-tot-app',
		'studio-cli-lch-1st-app',
		'studio-cli-usage-unique',
		'studio-cli-weekly-unq-app',
		'studio-cli-mon-unq-app',
	];
	let receivedAll: () => void;
	const allReceived = new Promise< void >( ( resolve ) => ( receivedAll = resolve ) );
	const server = createServer( async ( request, response ) => {
		const chunks = [];
		for await ( const chunk of request ) {
			chunks.push( chunk );
		}
		requests.push( JSON.parse( Buffer.concat( chunks ).toString() ) );
		responses.push( response );
		if ( requests.length === groups.length ) {
			receivedAll();
		}
	} );
	try {
		await build(
			mergeConfig( baseConfig, {
				configFile: false,
				root,
				logLevel: 'silent',
				build: { outDir: path.join( fixture, 'cli' ) },
				define: { __ENABLE_CLI_TELEMETRY__: true },
			} )
		);
		server.listen( 0, '127.0.0.1' );
		await once( server, 'listening' );
		const address = server.address();
		if ( ! address || typeof address === 'string' ) {
			throw new Error( 'Could not allocate a stats server port' );
		}
		const hook = path.join( fixture, 'fetch.mjs' );
		await writeFile(
			hook,
			`const fetch = globalThis.fetch;
			globalThis.fetch = ( url, options ) => {
				if ( url !== 'https://public-api.wordpress.com/wpcom/v2/studio-app/bump-stat' ) {
					throw new Error( 'Unexpected fetch: ' + url );
				}
				return fetch( 'http://127.0.0.1:${ address.port }', options );
			};`
		);
		const home = path.join( fixture, 'home' );
		await mkdir( home );
		const cli = promisify( execFile )(
			process.execPath,
			[ path.join( fixture, 'cli/main.mjs' ), 'list', '--format=json' ],
			{
				timeout: 10_000,
				env: {
					...process.env,
					NODE_OPTIONS: `--import=${ pathToFileURL( hook ).href }`,
					DEV_CONFIG_DIR: path.join( fixture, 'config' ),
					HOME: home,
					USERPROFILE: home,
					APPDATA: home,
					XDG_CONFIG_HOME: home,
					STUDIO_PROCESS_MANAGER_HOME: path.join( fixture, 'pm' ),
					NODE_ENV: 'production',
					NO_PROXY: '127.0.0.1',
					VITEST: '',
					CI: '',
					E2E: '',
				},
			}
		);
		// Bound the wait from the first request, not from CLI startup. If the CLI waits
		// for fetch, it cannot exit before this deadline (the request timeout is 5s).
		const firstRequest = once( server, 'request' );
		const finished = Promise.all( [ cli, allReceived ] );
		let exitDeadline: ReturnType< typeof setTimeout > | undefined;
		let requestDeadline: ReturnType< typeof setTimeout > | undefined;
		try {
			const [ result ] = await Promise.race( [
				finished,
				firstRequest.then(
					() =>
						new Promise< never >( ( _, reject ) => {
							exitDeadline = setTimeout(
								() => reject( new Error( 'CLI did not exit with responses pending' ) ),
								2_500
							);
						} )
				),
				new Promise< never >( ( _, reject ) => {
					// An exited CLI with no requests should fail, not leave a pending server.
					requestDeadline = setTimeout(
						() => reject( new Error( 'Missing launch stats' ) ),
						12_000
					);
				} ),
			] );
			expect( result.stdout.trim().split( '\n' ).at( -1 ) ).toBe( '[]' );
			expect( requests ).toEqual(
				expect.arrayContaining(
					groups.map( ( group ) => ( {
						group,
						stat: group === 'studio-cli-usage-unique' ? 'success' : process.platform,
					} ) )
				)
			);
			expect( requests ).toHaveLength( groups.length );
			expect( responses.every( ( response ) => ! response.destroyed ) ).toBe( true );
		} finally {
			clearTimeout( exitDeadline );
			clearTimeout( requestDeadline );
			for ( const response of responses ) {
				response.writeHead( 204 ).end();
			}
			await cli.catch( () => {} );
		}
	} finally {
		server.close();
		server.closeAllConnections();
		await rm( fixture, { recursive: true, force: true, maxRetries: 5 } );
	}
}, 90_000 );
