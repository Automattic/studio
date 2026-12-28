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
			ran.push( { ability: 'ready', input: {} } );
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
	const move = ( {
		running = [ 'home-a' ],
		paused = [],
		arriving = false,
		send = vi.fn(),
	}: {
		running?: string[];
		paused?: string[];
		arriving?: boolean;
		send?: () => Promise< never >;
	} = {} ) =>
		moveBotToSite(
			auth,
			{
				id: 'ledger',
				arriving,
				setArriving: async ( value ) =>
					void ran.push( { ability: `arriving: ${ value }`, input: {} } ),
				export: async () => {
					ran.push( { ability: 'export', input: {} } );
					return { bundle: {}, running, paused };
				},
			},
			send
		);
	const inputs = ( name: string ) =>
		ran.filter( ( { ability } ) => ability === name ).map( ( { input } ) => input );
	return { move, inputs, names: () => ran.map( ( { ability } ) => ability ) };
}

const runsMessages = { 'datamachine/get-step-types': { step_types: { message: {} } } };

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

it( 'takes the bot as it is once the site is ready, and off again with its automations when it doesn’t say hello', async () => {
	const { move, names } = stubSite( {
		...runsMessages,
		'datamachine/get-flows': { flows: [ automation( 4, 'home-a' ) ] },
	} );
	const send = vi.fn().mockRejectedValue( new Error( 'HTTP 400' ) );
	await expect( move( { send } ) ).rejects.toThrow( 'HTTP 400' );
	const order = [ 'ready', 'export', 'arriving: true', 'datamachine/import-agent' ];
	expect( names().filter( ( step ) => order.includes( step ) ) ).toEqual( order );
	expect( names().slice( -3 ) ).toEqual( [
		'datamachine/delete-agent',
		'datamachine/delete-pipeline',
		'arriving: false',
	] );
	expect( names() ).not.toContain( 'datamachine/resume-flow' );
} );

it( 'finishes a move that was interrupted between two automations', async () => {
	const { move, names, inputs } = stubSite( {
		...runsMessages,
		'agents/list-accessible-agents': { agents: [ { slug: 'ledger', label: 'Ledger' } ] },
		'datamachine/list-agents': { agents: [ { agent_id: 7, agent_slug: 'ledger' } ] },
		'datamachine/get-flows': {
			flows: [
				automation( 4, 'thread-done' ),
				automation( 5, 'home-b' ),
				automation( 6, 'home-c' ),
			],
		},
	} );
	await move( { arriving: true, running: [ 'home-a', 'home-b' ], paused: [ 'home-c' ] } );
	expect( names() ).not.toContain( 'datamachine/import-agent' );
	expect( inputs( 'datamachine/resume-flow' ) ).toEqual( [ { flow_id: 5 } ] );
	expect(
		inputs( 'datamachine/update-flow-step' ).map( ( { flow_step_id } ) => flow_step_id )
	).toEqual( [ 'step_5', 'step_6' ] );
} );

it( 'doesn’t move a bot with automations to a site that can’t run them', async () => {
	const { move, names } = stubSite( {
		'datamachine/get-step-types': { step_types: { agent_message: {} } },
	} );
	await expect( move() ).rejects.toThrow( 'can’t run the bot’s automations' );
	expect( names() ).not.toContain( 'datamachine/import-agent' );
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
	const { move, inputs } = stubSite( {
		...runsMessages,
		'datamachine/get-flows': { flows: [ feed( 4, 'home-a' ) ] },
		'datamachine/test-handler': readable && {
			packets: [ { metadata: { handler: 'rss', item_identifier: 'post-1' } } ],
		},
	} );
	await move();
	expect( inputs( 'datamachine/mark-items-processed' ) ).toEqual(
		readable
			? [ { flow_step_id: 'feed_4', source_type: 'rss', item_identifiers: [ 'post-1' ] } ]
			: []
	);
	expect( inputs( 'datamachine/resume-flow' ) ).toEqual( readable ? [ { flow_id: 4 } ] : [] );
} );
