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
				: ability in answers
				? answers[ ability ]
				: {
						'agents/list-accessible-agents': { agents: [] },
						'agents/list-channels': { channels: [ { id: 1, kind: 'channel', connector: '' } ] },
						'datamachine/import-agent': { success: true, agent_id: 7 },
						'datamachine/list-agents': { agents: [] },
				  }[ ability ] ?? { success: true };
		return Response.json( { code: 200, body: { data } } );
	} );
	const move = ( {
		running = [ 'home-a' ],
		paused = [],
		once = {},
		arriving = false,
		send = vi.fn(),
	}: {
		running?: string[];
		paused?: string[];
		once?: Record< string, number >;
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
					return { bundle: { files: { 'MEMORY.md': 'Learned since' } }, running, paused, once };
				},
				holdAutomations: async () => void ran.push( { ability: 'hold', input: {} } ),
				releaseAutomations: async () => void ran.push( { ability: 'release', input: {} } ),
			},
			send
		);
	const inputs = ( name: string ) =>
		ran.filter( ( { ability } ) => ability === name ).map( ( { input } ) => input );
	return { move, inputs, names: () => ran.map( ( { ability } ) => ability ) };
}

const runsMessages = { 'datamachine/get-step-types': { step_types: { message: {} } } };

const automation = ( id: number ) => ( {
	flow_id: id,
	pipeline_id: id,
	flow_config: {
		[ `step_${ id }` ]: {
			step_type: 'message',
			flow_step_settings: { agent: 'ledger', message: 'Check the invoices.', session_id: 'home' },
		},
	},
} );

// The site's automations, by the chat each wrote in at home. One without a chat was added on the site.
const automations = (
	chats: ( string | null )[],
	flow: ( id: number ) => object = automation
) => ( {
	'datamachine/get-pipelines': {
		pipelines: chats.map( ( chat, index ) => ( {
			pipeline_id: String( index + 4 ),
			portable_slug: chat ? `moved-from-studio-${ chat }` : 'made-there',
		} ) ),
	},
	'datamachine/get-flows': { flows: chats.map( ( _, index ) => flow( index + 4 ) ) },
} );

const onSite = {
	'agents/list-accessible-agents': { agents: [ { slug: 'ledger', label: 'Ledger' } ] },
	'datamachine/list-agents': { agents: [ { agent_id: 7, agent_slug: 'ledger' } ] },
};

it( 'takes the bot as it is once the site is ready, and off again with its automations when it doesn’t say hello', async () => {
	const { move, names } = stubSite( {
		...runsMessages,
		...automations( [ 'home-a' ] ),
		'datamachine/list-agents': onSite[ 'datamachine/list-agents' ],
	} );
	const send = vi.fn().mockRejectedValue( new Error( 'HTTP 400' ) );
	await expect( move( { send } ) ).rejects.toThrow( 'HTTP 400' );
	const order = [ 'ready', 'export', 'arriving: true', 'datamachine/import-agent' ];
	expect( names().filter( ( step ) => order.includes( step ) ) ).toEqual( order );
	expect( names().slice( -4 ) ).toEqual( [
		'datamachine/delete-pipeline',
		'release',
		'datamachine/delete-agent',
		'arriving: false',
	] );
	expect( names() ).not.toContain( 'datamachine/resume-flow' );
} );

it( 'brings the bot an interrupted move left there up to date, and pauses it here before it runs there', async () => {
	const { move, names, inputs } = stubSite( {
		...runsMessages,
		...onSite,
		...automations( [ 'home-a', 'home-b', null ] ),
	} );
	const once = { 'home-a': 1799071200 };
	await move( { arriving: true, running: [ 'home-a' ], paused: [ 'home-b' ], once } );
	expect( inputs( 'datamachine/update-flow' ) ).toMatchObject( [
		{ flow_id: 4, scheduling_config: { interval: 'one_time', timestamp: once[ 'home-a' ] } },
	] );
	expect( inputs( 'datamachine/import-agent' ) ).toMatchObject( [ { on_conflict: 'upgrade' } ] );
	expect( inputs( 'datamachine/write-agent-file' ) ).toMatchObject( [
		{ agent_id: 7, filename: 'MEMORY.md', content: 'Learned since' },
	] );
	expect( inputs( 'datamachine/delete-pipeline' ) ).toEqual( [
		{ pipeline_id: 4 },
		{ pipeline_id: 5 },
	] );
	expect( inputs( 'datamachine/resume-flow' ) ).toEqual( [ { flow_id: 4 } ] );
	const order = [
		'datamachine/delete-pipeline',
		'datamachine/import-agent',
		'hold',
		'datamachine/resume-flow',
	];
	expect( [ ...new Set( names().filter( ( step ) => order.includes( step ) ) ) ] ).toEqual( order );
	expect( names() ).not.toContain( 'datamachine/delete-agent' );
} );

it( 'fails when an automation didn’t arrive, before it’s paused here', async () => {
	const { move, names } = stubSite( { ...runsMessages, ...automations( [ 'home-a' ] ) } );
	await expect( move( { running: [ 'home-a', 'home-b' ] } ) ).rejects.toThrow( 'home-b' );
	expect( names() ).not.toContain( 'hold' );
} );

it.each( [
	[ 'turns them on here again once the site has none', false ],
	[ 'leaves them paused here while the site may still run them', true ],
] )( 'when a retry fails between two automations, it %s', async ( _, stuck ) => {
	let resumed = 0;
	const { move, names } = stubSite( {
		...runsMessages,
		...onSite,
		...automations( [ 'home-a', 'home-b' ] ),
		get 'datamachine/resume-flow'() {
			return { success: ++resumed < 2 };
		},
		get 'datamachine/delete-pipeline'() {
			return { success: ! stuck || resumed === 0 };
		},
	} );
	await expect( move( { arriving: true, running: [ 'home-a', 'home-b' ] } ) ).rejects.toThrow();
	expect( names().includes( 'release' ) ).toBe( ! stuck );
	expect( names() ).not.toContain( 'datamachine/delete-agent' );
	expect( names() ).not.toContain( 'arriving: false' );
} );

it( 'doesn’t move a bot with automations to a site that can’t run them', async () => {
	const { move, names } = stubSite( {
		'datamachine/get-step-types': { step_types: { agent_message: {} } },
	} );
	await expect( move() ).rejects.toThrow( 'can’t run the bot’s automations' );
	expect( names() ).not.toContain( 'datamachine/import-agent' );
} );

const feed = ( id: number ) => ( {
	...automation( id ),
	flow_config: {
		[ `feed_${ id }` ]: {
			step_type: 'fetch',
			handler_slugs: [ 'rss' ],
			handler_configs: { rss: { feed_url: 'https://example.com/feed/' } },
		},
		...automation( id ).flow_config,
	},
} );

it.each( [
	[ 'turns on an automation that reads a feed, past what the feed has now', true ],
	[ 'keeps an automation paused when the site can’t read its feed', false ],
] )( '%s', async ( _, readable ) => {
	const { move, inputs } = stubSite( {
		...runsMessages,
		...automations( [ 'home-a' ], feed ),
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

it( 'leaves a bot of the same name alone when the site refuses the import', async () => {
	const { move, names } = stubSite( {
		...runsMessages,
		'datamachine/list-agents': onSite[ 'datamachine/list-agents' ],
		'datamachine/import-agent': { success: false },
	} );
	await expect( move( { running: [] } ) ).rejects.toThrow();
	expect( names() ).toContain( 'datamachine/import-agent' );
	expect( names() ).not.toContain( 'datamachine/delete-agent' );
} );
