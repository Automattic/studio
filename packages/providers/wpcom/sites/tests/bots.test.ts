import { afterEach, expect, it, vi } from 'vitest';
import { moveBotToSite } from '../bots';

afterEach( () => vi.unstubAllGlobals() );

function setup( { arriving = false }: { arriving?: boolean } = {} ) {
	const ran: string[] = [];
	const answers: Record< string, unknown > = {
		'agents/list-accessible-agents': {
			agents: arriving ? [ { slug: 'ledger', label: 'Ledger' } ] : [],
		},
		'datamachine/import-agent': { success: true, agent_id: 7 },
		'agents/list-channels': { channels: [ { id: 1, kind: 'channel', connector: '' } ] },
		'agents/create-conversation-session': { session: { session_id: 'hello' } },
	};
	vi.stubGlobal( 'fetch', async ( url: string, { body }: RequestInit ) => {
		if ( url.endsWith( '/managed-agent-runtime/site-agent' ) ) {
			ran.push( 'ready' );
			return Response.json( { enabled: true, state: 'ready', error: null } );
		}
		const [ , ability ] = /abilities\/([a-z-]+\/[a-z-]+)\/run/.exec(
			JSON.parse( String( body ) ).path
		)!;
		ran.push( ability );
		return Response.json( { code: 200, body: { data: answers[ ability ] ?? {} } } );
	} );
	const send = vi.fn().mockRejectedValue( new Error( 'HTTP 400' ) );
	const bot = {
		id: 'ledger',
		arriving,
		setArriving: async ( value: boolean ) => void ran.push( `arriving: ${ value }` ),
		export: async () => {
			ran.push( 'export' );
			return {};
		},
	};
	return { ran, move: () => moveBotToSite( { token: 'secret', blogId: 123 }, bot, send ) };
}

it( 'takes the bot as it is once the site is ready, and off again when it doesn’t say hello', async () => {
	const { ran, move } = setup();
	await expect( move() ).rejects.toThrow( 'HTTP 400' );
	const order = [ 'ready', 'export', 'arriving: true', 'datamachine/import-agent' ];
	expect( ran.filter( ( step ) => order.includes( step ) ) ).toEqual( order );
	expect( ran.slice( -2 ) ).toEqual( [ 'datamachine/delete-agent', 'arriving: false' ] );
} );

it( 'goes on with a bot that an interrupted move left on the site', async () => {
	const { ran, move } = setup( { arriving: true } );
	// It got as far as the hello, instead of refusing the site.
	await expect( move() ).rejects.toThrow( 'HTTP 400' );
	expect( ran ).toContain( 'agents/create-conversation-session' );
	expect( ran ).not.toContain( 'datamachine/import-agent' );
	expect( ran ).not.toContain( 'datamachine/delete-agent' );
} );
