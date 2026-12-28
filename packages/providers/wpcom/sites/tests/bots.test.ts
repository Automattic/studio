import { afterEach, expect, it, vi } from 'vitest';
import { moveBotToSite } from '../bots';

afterEach( () => vi.unstubAllGlobals() );

it( 'leaves the site without the bot when it doesn’t say hello there', async () => {
	const ran: string[] = [];
	const answers: Record< string, unknown > = {
		'agents/list-accessible-agents': { agents: [] },
		'datamachine/import-agent': { success: true, agent_id: 7 },
		'agents/list-channels': { channels: [ { id: 1, kind: 'channel', connector: '' } ] },
		'agents/create-conversation-session': { session: { session_id: 'hello' } },
	};
	vi.stubGlobal( 'fetch', async ( url: string, { body }: RequestInit ) => {
		if ( url.endsWith( '/managed-agent-runtime/site-agent' ) ) {
			return Response.json( { enabled: true, state: 'ready', error: null } );
		}
		const [ , ability ] = /abilities\/([a-z-]+\/[a-z-]+)\/run/.exec(
			JSON.parse( String( body ) ).path
		)!;
		ran.push( ability );
		return Response.json( { code: 200, body: { data: answers[ ability ] ?? {} } } );
	} );
	const send = vi.fn().mockRejectedValue( new Error( 'HTTP 400' ) );
	await expect(
		moveBotToSite( { token: 'secret', blogId: 123 }, { id: 'ledger', bundle: {} }, send )
	).rejects.toThrow( 'HTTP 400' );
	expect( ran.at( -1 ) ).toBe( 'datamachine/delete-agent' );
} );
