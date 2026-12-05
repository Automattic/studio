/**
 * @vitest-environment node
 *
 * `studio site create` with no flags in a real terminal: each question of the wizard is shown and
 * waits for an answer, and the answers make the site.
 *
 * Requires the CLI to be built first (`npm run cli:build`).
 */
import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	setupCliEnv,
	type CliEnv,
} from './helpers/cli-e2e';
import { runCliInTerminal, type CliTerminal } from './helpers/cli-terminal';

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio site create wizard', () => {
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

	it( 'creates the site the answers describe', { tags: [ 'e2e' ], timeout: 120_000 }, async () => {
		env = setupCliEnv();
		terminal = runCliInTerminal( [ 'site', 'create', '--no-start', '--skip-browser' ], env );

		const answers: Array< [ string, string ] > = [
			[ 'Site name:', 'Wizard Site' ],
			[ 'Site path:', path.join( 'sites', 'wizard-site' ) ],
			[ 'WordPress version:', '' ],
			[ 'PHP version:', '' ],
			[ 'Custom domain (leave empty to skip):', '' ],
			[ 'Admin username:', 'navigator' ],
			[ 'Admin password (leave empty to auto-generate):', 'wizard-password' ],
			[ 'Admin email:', '' ],
		];
		for ( const [ question, answer ] of answers ) {
			await terminal.waitForPrompt( question );
			terminal.type( `${ answer }\r` );
		}

		await terminal.waitForText( 'Site created successfully', 60_000 );
		expect( await terminal.exited ).toBe( 0 );
		expect( readConfigFile( env ).sites ).toEqual( [
			expect.objectContaining( {
				name: 'Wizard Site',
				path: path.join( fs.realpathSync( env.sitesDir ), 'wizard-site' ),
				adminUsername: 'navigator',
			} ),
		] );
	} );
} );
