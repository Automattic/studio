/** @vitest-environment node */
import http from 'node:http';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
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
			} );
		} finally {
			await otherApp?.close();
			await runCli( [ 'site', 'stop', '--all' ], env );
			cleanupCliEnv( env );
		}
	}
);
