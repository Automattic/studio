import { afterEach, expect, it, vi } from 'vitest';
import { moveBotToSite } from '../bots';

vi.mock( '../agent', async ( original ) => ( {
	...( await original< object >() ),
	getSiteConversation: async () => ( { messages: [ { agent: 'ledger' } ] } ),
} ) );

afterEach( () => vi.unstubAllGlobals() );

const auth = { token: 'secret', blogId: 123 };

function stubSite( answers: Record< string, unknown > ) {
	const ran: { ability: string; input: Record< string, unknown > }[] = [];
	let threads = 0;
	vi.stubGlobal( 'fetch', async ( url: string, { body }: RequestInit = {} ) => {
		if ( url.endsWith( '/managed-agent-runtime/site-agent' ) ) {
			return Response.json( { enabled: true, state: 'ready', error: null } );
		}
		const { path, body: inner } = JSON.parse( String( body ) );
		const [ , ability ] = /abilities\/([a-z-]+\/[a-z-]+)\/run/.exec( path )!;
		ran.push( {
			ability,
			input: ( typeof inner === 'string' ? JSON.parse( inner ) : inner )?.input,
		} );
		const data =
			ability === 'agents/create-conversation-session'
				? { session: { session_id: `thread-${ ++threads }` } }
				: {
						'agents/list-accessible-agents': { agents: [] },
						'agents/list-channels': { channels: [ { id: 1, kind: 'channel', connector: '' } ] },
						'datamachine/import-agent': { success: true, agent_id: 7 },
						...answers,
				  }[ ability ] ?? { success: true };
		return Response.json( { code: 200, body: { data } } );
	} );
	return ran;
}

const automation = ( id: number, session_id: string ) => ( {
	flow_id: id,
	pipeline_id: id,
	flow_config: {
		[ `step_${ id }` ]: {
			step_type: 'message',
			flow_step_settings: { agent: 'ledger', message: 'Check the invoices.', session_id },
		},
	},
} );

it( 'leaves the site without the bot and its automations when it doesn’t say hello there', async () => {
	const ran = stubSite( {
		'datamachine/get-step-types': { step_types: { message: {} } },
		'datamachine/get-flows': { flows: [ automation( 4, 'home-a' ) ] },
	} );
	const send = vi.fn().mockRejectedValue( new Error( 'HTTP 400' ) );
	await expect(
		moveBotToSite( auth, { id: 'ledger', bundle: { flows: [ {} ] }, running: [ 'home-a' ] }, send )
	).rejects.toThrow( 'HTTP 400' );
	expect( ran.slice( -2 ).map( ( { ability } ) => ability ) ).toEqual( [
		'datamachine/delete-pipeline',
		'datamachine/delete-agent',
	] );
	expect( ran.some( ( { ability } ) => ability === 'datamachine/resume-flow' ) ).toBe( false );
} );

it( 'doesn’t move a bot with automations to a site that can’t run them', async () => {
	const ran = stubSite( { 'datamachine/get-step-types': { step_types: { agent_message: {} } } } );
	await expect(
		moveBotToSite( auth, { id: 'ledger', bundle: { flows: [ {} ] }, running: [] }, vi.fn() )
	).rejects.toThrow( 'can’t run the bot’s automations' );
	expect( ran.some( ( { ability } ) => ability === 'datamachine/import-agent' ) ).toBe( false );
} );

const feed = ( id: number, session_id: string ) => ( {
	...automation( id, session_id ),
	flow_config: {
		[ `feed_${ id }` ]: {
			step_type: 'fetch',
			handler_slugs: [ 'rss' ],
			handler_configs: { rss: { feed_url: 'https://example.com/feed/' } },
		},
		...automation( id, session_id ).flow_config,
	},
} );

it.each( [
	[ 'turns on an automation that reads a feed, past what the feed has now', true ],
	[ 'keeps an automation paused when the site can’t read its feed', false ],
] )( '%s', async ( _, readable ) => {
	const ran = stubSite( {
		'datamachine/get-step-types': { step_types: { message: {} } },
		'datamachine/get-flows': { flows: [ feed( 4, 'home-a' ) ] },
		'datamachine/test-handler': readable && {
			packets: [ { metadata: { handler: 'rss', item_identifier: 'post-1' } } ],
		},
	} );
	await moveBotToSite(
		auth,
		{ id: 'ledger', bundle: { flows: [ {} ] }, running: [ 'home-a' ] },
		vi.fn()
	);
	const inputs = ( name: string ) =>
		ran.filter( ( { ability } ) => ability === name ).map( ( { input } ) => input );
	expect( inputs( 'datamachine/mark-items-processed' ) ).toEqual(
		readable
			? [ { flow_step_id: 'feed_4', source_type: 'rss', item_identifiers: [ 'post-1' ] } ]
			: []
	);
	expect( inputs( 'datamachine/resume-flow' ) ).toEqual( readable ? [ { flow_id: 4 } ] : [] );
} );
