/**
 * @vitest-environment node
 *
 * Who answers in a local chat, with the Data Machine the home installs. Requires the built CLI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	runCli,
	setupCliEnv,
	type CliEnv,
} from '../../commands/site/tests/helpers/cli-e2e';
import { HOME_HEADER } from './php';

describe.skipIf( ! cliE2ePrerequisitesMet() )(
	'the turns of a local chat',
	{ tags: [ 'e2e' ] },
	() => {
		let env: CliEnv;

		beforeAll( async () => {
			vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
			env = setupCliEnv();
			const input = path.join( env.root, 'bot.json' );
			for ( const name of [ 'Ledger', 'Scout' ] ) {
				fs.writeFileSync( input, JSON.stringify( { name, job: 'Help.' } ) );
				const { code, stderr } = await runCli(
					[ 'code', 'organization-bot', 'save', `--input-file=${ input }` ],
					env
				);
				expect( code, stderr ).toBe( 0 );
			}
		}, 240_000 );
		afterAll( async () => {
			vi.unstubAllEnvs();
			await cleanupCliEnv( env );
		}, 60_000 );

		async function take( input: Record< string, unknown > ) {
			const { port, secret } = JSON.parse(
				fs.readFileSync( path.join( env.configDir, 'organization', 'server.json' ), 'utf8' )
			);
			const response = await fetch( `http://localhost:${ port }/`, {
				method: 'POST',
				headers: { [ HOME_HEADER ]: secret },
				body: JSON.stringify( {
					do: 'turn',
					timezone: 'UTC',
					mentions: [],
					siteBots: [],
					...input,
				} ),
			} );
			const { result, error } = await response.json();
			expect( error ).toBeUndefined();
			return result as { chat: string; turn: { agent: string; judge: boolean } | null };
		}
		// Ends each turn and lists who had one. `mentions` are those of the first reply.
		async function answer(
			{ chat, turn }: Awaited< ReturnType< typeof take > >,
			mentions: string[] = []
		) {
			const took: string[] = [];
			while ( turn && took.length < 9 ) {
				took.push( turn.judge ? `${ turn.agent }, if it wants` : turn.agent );
				const ended = { turn, status: 'completed', reply: 'OK', mentions };
				( { turn } = await take( { chat, ended } ) );
				mentions = [];
			}
			return took;
		}

		it( 'gives a waiting bot one turn when the reply before it names it too', async () => {
			const first = await take( {
				session: crypto.randomUUID(),
				message: '@ledger @scout Hi',
				mentions: [ 'ledger', 'scout' ].map( ( id ) => ( { type: 'agent', id } ) ),
			} );
			expect( await answer( first, [ 'scout' ] ) ).toEqual( [
				'ledger',
				'scout',
				'ledger, if it wants',
			] );
		} );
	}
);
