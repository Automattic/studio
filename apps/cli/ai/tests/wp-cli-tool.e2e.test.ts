/**
 * @vitest-environment node
 *
 * The agent's `wp_cli` tool runs its commands on a WordPress kept loaded (a
 * worker that forks a child per command), and gives the output a WP-CLI
 * process gives. Calls the tool on a real site through the built CLI's MCP
 * server, and compares each result with the same command run by `studio wp`,
 * which starts a WP-CLI process.
 *
 * Requires the CLI to be built first (`npm run cli:build`); the suite skips
 * itself otherwise. Forking needs pcntl, which Windows lacks, so it runs every
 * command in a WP-CLI process there and the suite skips itself too.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	CLI_MAIN,
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	getCliProcessEnv,
	runCli,
	setupCliEnv,
	type CliEnv,
	type CliResult,
} from 'cli/commands/site/tests/helpers/cli-e2e';

// A client of `studio mcp` over stdio, which calls the wp_cli tool.
function startMcp( env: CliEnv ) {
	const child: ChildProcessWithoutNullStreams = spawn( process.execPath, [ CLI_MAIN, 'mcp' ], {
		env: getCliProcessEnv( env ),
	} );
	const answers = new Map< number, ( message: { result?: unknown; error?: unknown } ) => void >();
	let buffer = '';
	let lastId = 0;
	child.stdout.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
		buffer += chunk;
		let end;
		while ( ( end = buffer.indexOf( '\n' ) ) >= 0 ) {
			const message = JSON.parse( buffer.slice( 0, end ) );
			buffer = buffer.slice( end + 1 );
			answers.get( message.id )?.( message );
		}
	} );
	const send = ( message: object ) => child.stdin.write( JSON.stringify( message ) + '\n' );
	const request = ( method: string, params: object ) =>
		new Promise< { result?: unknown; error?: unknown } >( ( resolve ) => {
			const id = ++lastId;
			answers.set( id, resolve );
			send( { jsonrpc: '2.0', id, method, params } );
		} );
	return {
		async initialize() {
			await request( 'initialize', {
				protocolVersion: '2025-06-18',
				capabilities: {},
				clientInfo: { name: 'wp-cli-tool-e2e', version: '1' },
			} );
			send( { jsonrpc: '2.0', method: 'notifications/initialized' } );
		},
		async wpCli( sitePath: string, command: string ): Promise< string > {
			const { result, error } = await request( 'tools/call', {
				name: 'wp_cli',
				arguments: { nameOrPath: sitePath, command },
			} );
			expect( error ).toBeUndefined();
			return ( result as { content: { text: string }[] } ).content[ 0 ].text;
		},
		stop: () => child.kill(),
	};
}

// What the wp_cli tool reports for a WP-CLI process's output.
function toolText( { code, stdout, stderr }: CliResult ): string {
	let output = stdout;
	if ( stderr ) {
		output += ( output ? '\n' : '' ) + `stderr: ${ stderr }`;
	}
	if ( code !== 0 ) {
		return `Failed to run WP-CLI command: ${ output }\nExit code: ${ code }`;
	}
	return output || 'Command completed with no output.';
}

describe.skipIf( ! cliE2ePrerequisitesMet() || process.platform === 'win32' )(
	'CLI e2e: the wp_cli tool on a WordPress kept loaded',
	() => {
		let env: CliEnv;
		let sitePath: string;
		let mcp: ReturnType< typeof startMcp >;
		const cold = async ( ...args: string[] ) =>
			toolText( await runCli( [ 'wp', '--path', sitePath, ...args ], env ) );

		beforeAll( async () => {
			env = setupCliEnv();
			sitePath = path.join( env.sitesDir, 'warm-wp-cli' );
			const created = await runCli(
				[
					'site',
					'create',
					'--name',
					'Warm WP-CLI',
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
			expect( created.code, created.stderr ).toBe( 0 );
			mcp = startMcp( env );
			await mcp.initialize();
		}, 120_000 );

		afterAll( () => {
			mcp?.stop();
			if ( env ) {
				cleanupCliEnv( env );
			}
		} );

		it(
			'gives the output of a WP-CLI process, reading the site as it is now',
			{ tags: [ 'e2e' ], timeout: 120_000 },
			async () => {
				// Each command runs in a child of the same process, which started once.
				const startedAt = 'eval \'echo $_SERVER["REQUEST_TIME_FLOAT"];\'';
				const worker = await mcp.wpCli( sitePath, startedAt );
				expect( await mcp.wpCli( sitePath, startedAt ) ).toBe( worker );

				const commands: [ string, string[] ][] = [
					[ 'option get blogname', [ 'option', 'get', 'blogname' ] ],
					[ 'post list --format=ids', [ 'post', 'list', '--format=ids' ] ],
					[ 'option get no_such_option', [ 'option', 'get', 'no_such_option' ] ],
					[ "eval 'echo 1;'", [ 'eval', 'echo 1;' ] ],
				];
				for ( const [ command, args ] of commands ) {
					expect( await mcp.wpCli( sitePath, command ), command ).toBe( await cold( ...args ) );
				}

				const created = await mcp.wpCli(
					sitePath,
					'post create --post_title="Warm post" --post_status=publish --porcelain'
				);
				expect( created ).toMatch( /^\d+\n$/ );
				const id = created.trim();
				for ( const [ command, args ] of [
					[ `post get ${ id } --field=post_title`, [ 'post', 'get', id, '--field=post_title' ] ],
					[ 'post list --format=ids', [ 'post', 'list', '--format=ids' ] ],
				] as [ string, string[] ][] ) {
					expect( await mcp.wpCli( sitePath, command ), command ).toBe( await cold( ...args ) );
				}
				expect( await mcp.wpCli( sitePath, `post get ${ id } --field=post_title` ) ).toBe(
					'Warm post\n'
				);
			}
		);
	}
);
