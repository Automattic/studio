/**
 * @vitest-environment node
 *
 * `studio auth login` in a real terminal, signed out: the paste prompt stays on screen and a
 * pasted token signs in. The browser and WordPress.com are stubbed (see terminal-stubs.mjs).
 *
 * Requires the CLI to be built first (`npm run cli:build`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	setupCliEnv,
	type CliEnv,
} from 'cli/commands/site/tests/helpers/cli-e2e';
import { runCliInTerminal, type CliTerminal } from 'cli/commands/site/tests/helpers/cli-terminal';

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio auth login', () => {
	let env: CliEnv | undefined;
	let terminal: CliTerminal | undefined;

	afterEach( async () => {
		terminal?.kill();
		terminal = undefined;
		if ( env ) {
			await cleanupCliEnv( env );
			env = undefined;
		}
	}, 60_000 );

	it(
		'keeps the token prompt on screen and signs in with the pasted token',
		{ tags: [ 'e2e' ], timeout: 60_000 },
		async () => {
			env = setupCliEnv();
			terminal = runCliInTerminal( [ 'auth', 'login' ], env );

			await terminal.waitForPrompt( 'Address or token:' );
			const lines = ( await terminal.screen() ).filter( ( line ) => line.trim() );
			expect( lines.at( -1 ) ).toContain( 'Address or token:' );

			terminal.type( 'e2e-token\r' );
			await terminal.waitForText( 'Authentication completed successfully!' );
			expect( await terminal.exited ).toBe( 0 );
			expect( readConfigFile( env ) ).toMatchObject( {
				providers: { configs: { wpcom: { token: 'e2e-token' } } },
			} );
		}
	);
} );
