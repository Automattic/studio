/**
 * @vitest-environment node
 *
 * `studio push` and `studio pull` in a real terminal: signing in from inside the command, the
 * WordPress.com site pickers and the picker of what to push. Both are cancelled before anything is
 * sent. WordPress.com is a local stub with two sites (see terminal-stubs.mjs).
 *
 * Requires the CLI to be built first (`npm run cli:build`).
 */
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	runCli,
	setupCliEnv,
	type CliEnv,
} from 'cli/commands/site/tests/helpers/cli-e2e';
import { runCliInTerminal, type CliTerminal } from 'cli/commands/site/tests/helpers/cli-terminal';

const ESCAPE = '\x1b';
const DOWN = '\x1b[B';
const LEFT = '\x1b[D';

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio push and pull pickers', () => {
	let env: CliEnv | undefined;
	let terminal: CliTerminal | undefined;

	afterEach( () => {
		terminal?.kill();
		terminal = undefined;
		if ( env ) {
			cleanupCliEnv( env );
			env = undefined;
		}
	} );

	async function createSite( cliEnv: CliEnv ) {
		const sitePath = path.join( cliEnv.sitesDir, 'sync-site' );
		const result = await runCli(
			[
				'site',
				'create',
				'--name',
				'Sync Site',
				'--path',
				sitePath,
				'--wp',
				'latest',
				'--no-start',
				'--skip-browser',
				'--skip-log-details',
			],
			cliEnv,
			{ offline: true }
		);
		expect( result.code, result.stderr ).toBe( 0 );
		return sitePath;
	}

	async function lineWith( text: string ) {
		return ( await terminal!.screen() ).find( ( line ) => line.includes( text ) ) ?? '';
	}

	it(
		'signs in, picks a site and the items to push',
		{ tags: [ 'e2e' ], timeout: 120_000 },
		async () => {
			env = setupCliEnv();
			const sitePath = await createSite( env );
			terminal = runCliInTerminal( [ 'push', '--path', sitePath ], env );

			await terminal.waitForPrompt( 'Log in now?' );
			terminal.type( 'y\r' );
			await terminal.waitForPrompt( 'Authentication token:' );
			terminal.type( 'e2e-token\r' );

			await terminal.waitForPrompt( 'Select a site to push to' );
			expect( await lineWith( 'E2E Shop' ) ).not.toBe( '' );
			terminal.type( 'blog' );
			await terminal.waitForPrompt( 'blog' );
			expect( await lineWith( 'E2E Shop' ) ).toBe( '' );
			terminal.type( '\r' );

			await terminal.waitForPrompt( 'Select items to sync' );
			expect( await lineWith( 'Database' ) ).toContain( '◉' );
			expect( await lineWith( 'plugins/' ) ).toContain( '◉' );
			terminal.type( `${ DOWN } ` );
			await terminal.waitForPrompt( '◯ ▾ wp-content/' );
			expect( await lineWith( 'Database' ) ).toContain( '◉' );
			expect( await lineWith( 'plugins/' ) ).toContain( '◯' );
			terminal.type( LEFT );
			await terminal.waitForPrompt( '◯ ▸ wp-content/' );
			expect( await lineWith( 'plugins/' ) ).toBe( '' );

			terminal.type( ESCAPE );
			expect( await terminal.exited ).toBe( 0 );
			expect( readConfigFile( env ) ).toMatchObject( {
				providers: { configs: { wpcom: { token: 'e2e-token' } } },
			} );
		}
	);

	it(
		'picks the site to pull from among the account sites',
		{ tags: [ 'e2e' ], timeout: 120_000 },
		async () => {
			env = setupCliEnv();
			const sitePath = await createSite( env );
			terminal = runCliInTerminal( [ 'auth', 'login' ], env );
			await terminal.waitForPrompt( 'Authentication token:' );
			terminal.type( 'e2e-token\r' );
			expect( await terminal.exited ).toBe( 0 );

			terminal = runCliInTerminal( [ 'pull', '--path', sitePath ], env );
			await terminal.waitForPrompt( 'Select a site to pull from' );
			expect( await lineWith( 'E2E Shop' ) ).not.toBe( '' );
			expect( await lineWith( 'E2E Blog' ) ).not.toBe( '' );

			terminal.type( ESCAPE );
			expect( await terminal.exited ).toBe( 0 );
		}
	);
} );
