/** @vitest-environment node */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
	CLI_MAIN,
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	getCliProcessEnv,
	readConfigFile,
	runCli,
	setupCliEnv,
} from './helpers/cli-e2e';
import type { AddressInfo } from 'node:net';

async function listen( port = 0 ) {
	const server = http.createServer( ( _request, response ) => response.end( 'Other app' ) );
	await new Promise< void >( ( resolve, reject ) => {
		server.once( 'error', reject );
		server.listen( port, 'localhost', resolve );
	} );
	return {
		port: ( server.address() as AddressInfo ).port,
		close: () =>
			new Promise< void >( ( resolve ) => {
				server.closeAllConnections();
				server.close( () => resolve() );
			} ),
	};
}

it.skipIf( ! cliE2ePrerequisitesMet() )(
	'changes a conflicted site’s port, migrates links, and restarts on a subsequent edit',
	{ tags: [ 'e2e' ], timeout: 120_000 },
	async () => {
		const env = setupCliEnv();
		const sitePath = path.join( env.sitesDir, 'port-change-site' );
		const run = async ( ...args: string[] ) => {
			const result = await runCli( args, env );
			expect( result.code, result.stderr ).toBe( 0 );
			return result.stdout.trim();
		};
		const getSite = () => readConfigFile( env ).sites.find( ( site ) => site.path === sitePath )!;
		const startArgs = [
			'site',
			'start',
			'--path',
			sitePath,
			'--skip-browser',
			'--skip-log-details',
		];
		let otherApp: Awaited< ReturnType< typeof listen > > | undefined;

		try {
			await run(
				'site',
				'create',
				'--path',
				sitePath,
				'--name',
				'Port test',
				'--no-start',
				'--skip-browser',
				'--skip-log-details'
			);
			const original = getSite();
			const oldUrl = `http://localhost:${ original.port }`;
			const postId = await run(
				'wp',
				'post',
				'create',
				'--path',
				sitePath,
				'--post_title=Port test',
				`--post_content=<a href="${ oldUrl }/sample-page/">Local page</a>`,
				'--post_status=publish',
				'--porcelain'
			);
			const links = {
				media: `${ oldUrl }/wp-content/uploads/image.png`,
				encoded: encodeURIComponent( `${ oldUrl }/sample-page/` ),
				escaped: String.raw`http:\/\/localhost:${ original.port }\/sample-page\/`,
				relative: `//localhost:${ original.port }/sample-page/`,
				encodedRelative: encodeURIComponent( `//localhost:${ original.port }/sample-page/` ),
				escapedRelative: String.raw`\/\/localhost:${ original.port }\/sample-page\/`,
				otherScheme: `https://localhost:${ original.port }/sample-page/`,
				remote: 'https://example.com/image.png',
				nearMatch: `${ oldUrl }5/image.png`,
			};
			await run(
				'wp',
				'option',
				'update',
				'port_test_links',
				JSON.stringify( links ),
				'--format=json',
				'--path',
				sitePath
			);

			otherApp = await listen( Number( original.port ) );
			const failedStart = await runCli( startArgs, env );
			expect( failedStart.code ).not.toBe( 0 );
			expect( failedStart.stderr ).toContain( `using port ${ original.port }` );

			const busyPort = await listen();
			try {
				const failedEdit = await runCli(
					[ 'config', 'set', '--path', sitePath, '--port', String( busyPort.port ) ],
					env
				);
				expect( failedEdit.code ).not.toBe( 0 );
				expect( failedEdit.stderr ).toContain( `Port ${ busyPort.port } is unavailable.` );
			} finally {
				await busyPort.close();
			}
			expect( getSite().port ).toBe( original.port );

			const available = await listen();
			await available.close();
			await run( 'site', 'set', '--path', sitePath, '--port', String( available.port ) );
			expect( getSite() ).toMatchObject( { id: original.id, port: available.port } );
			await run( ...startArgs );
			expect( await fetch( oldUrl ).then( ( response ) => response.text() ) ).toBe( 'Other app' );

			const next = await listen();
			await next.close();
			await run( 'config', 'set', '--path', sitePath, '--port', String( next.port ) );
			const nextUrl = `http://localhost:${ next.port }`;
			const admin = await fetch( `${ nextUrl }/wp-admin/`, { redirect: 'manual' } );
			expect( admin.headers.get( 'location' ) ).toContain( `${ nextUrl }/wp-login.php` );
			const post = await fetch( `${ nextUrl }/?p=${ postId }` );
			expect( await post.text() ).toContain( `href="${ nextUrl }/sample-page/"` );
			const savedLinks = JSON.parse(
				await run( 'wp', 'option', 'get', 'port_test_links', '--format=json', '--path', sitePath )
			);
			expect( savedLinks ).toEqual( {
				...links,
				media: `${ nextUrl }/wp-content/uploads/image.png`,
				encoded: encodeURIComponent( `${ nextUrl }/sample-page/` ),
				escaped: String.raw`http:\/\/localhost:${ next.port }\/sample-page\/`,
				relative: `//localhost:${ next.port }/sample-page/`,
				encodedRelative: encodeURIComponent( `//localhost:${ next.port }/sample-page/` ),
				escapedRelative: String.raw`\/\/localhost:${ next.port }\/sample-page\/`,
			} );
		} finally {
			await otherApp?.close();
			await runCli( [ 'site', 'stop', '--all' ], env );
			cleanupCliEnv( env );
		}
	}
);

it.skipIf( ! cliE2ePrerequisitesMet() || process.platform === 'win32' )(
	'restores the original address on startup after an interrupted database rewrite',
	{ tags: [ 'e2e' ], timeout: 120_000 },
	async () => {
		const env = setupCliEnv();
		const sitePath = path.join( env.sitesDir, 'interrupted-port-change' );
		const run = async ( ...args: string[] ) => {
			const result = await runCli( args, env );
			expect( result.code, result.stderr ).toBe( 0 );
			return result.stdout.trim();
		};
		const getSite = () => readConfigFile( env ).sites.find( ( site ) => site.path === sitePath )!;
		const start = () =>
			run( 'site', 'start', '--path', sitePath, '--skip-browser', '--skip-log-details' );
		const getStoredLink = () => run( 'wp', 'option', 'get', 'port_test_link', '--path', sitePath );

		try {
			await run( 'site', 'create', '--path', sitePath, '--skip-browser', '--skip-log-details' );
			const originalPort = getSite().port;
			const oldLink = `http://localhost:${ originalPort }/sample-page/`;
			await run( 'wp', 'option', 'update', 'port_test_link', oldLink, '--path', sitePath );

			const available = await listen();
			await available.close();
			const marker = path.join( env.root, 'first-replacement-finished' );
			const wpCliConfig = path.join( env.root, 'wp-cli.yml' );
			const hook = path.join( sitePath, 'interrupt-port-test.php' );
			await writeFile( wpCliConfig, `require:\n  - ${ JSON.stringify( hook ) }\n` );
			await writeFile(
				hook,
				`<?php WP_CLI::add_hook( 'after_invoke:search-replace', function () {
					file_put_contents( ${ JSON.stringify( marker ) }, '' );
					sleep( 30 );
				} );`
			);

			const change = spawn(
				process.execPath,
				[ CLI_MAIN, 'config', 'set', '--path', sitePath, '--port', String( available.port ) ],
				{
					env: { ...getCliProcessEnv( env ), WP_CLI_CONFIG_PATH: wpCliConfig },
					stdio: [ 'ignore', 'pipe', 'pipe' ],
				}
			);
			const closed = once( change, 'close' );
			let output = '';
			change.stdout.on( 'data', ( chunk ) => ( output += chunk.toString() ) );
			change.stderr.on( 'data', ( chunk ) => ( output += chunk.toString() ) );
			try {
				await expect
					.poll( () => existsSync( marker ) || change.exitCode !== null, { timeout: 20_000 } )
					.toBe( true );
				expect( existsSync( marker ), output ).toBe( true );
			} finally {
				change.kill( 'SIGTERM' );
				await closed;
				await rm( wpCliConfig );
			}
			expect( getSite() ).toHaveProperty( 'pendingPortChange.database' );
			expect( getSite().port ).toBe( originalPort );
			expect( await getStoredLink() ).toBe( `http://localhost:${ available.port }/sample-page/` );

			await start();
			expect( getSite() ).not.toHaveProperty( 'pendingPortChange' );
			expect( await getStoredLink() ).toBe( oldLink );
			const home = await fetch( `http://localhost:${ originalPort }/` );
			expect( home.ok ).toBe( true );
			await home.arrayBuffer();
		} finally {
			await runCli( [ 'site', 'stop', '--all' ], env );
			cleanupCliEnv( env );
		}
	}
);
