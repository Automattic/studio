// @vitest-environment node
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { json } from 'node:stream/consumers';
import { normalizeContext } from '@earendil-works/pi-ai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { wpcomSites } from '../index';
import type { SiteConversation } from '../../../types';

const requests: { method?: string; path?: string; headers: IncomingHttpHeaders; body: unknown }[] =
	[];
type Reply = { status?: number; body: object };
let reply: Reply | ( ( body: unknown ) => Reply );
const server = createServer( async ( req, res ) => {
	const body = req.method === 'GET' ? undefined : await json( req );
	requests.push( { method: req.method, path: req.url, headers: req.headers, body } );
	const response = typeof reply === 'function' ? reply( body ) : reply;
	res
		.writeHead( response.status ?? 200 )
		.end( JSON.stringify( { jsonrpc: '2.0', ...response.body } ) );
} );
const config = { token: 'secret' } as never;

beforeEach( async () => {
	requests.length = 0;
	server.listen( 0, '127.0.0.1' );
	await once( server, 'listening' );
	const { port } = server.address() as { port: number };
	const send = globalThis.fetch;
	vi.stubGlobal( 'fetch', ( url: string, init: RequestInit ) =>
		send( url.replace( 'https://public-api.wordpress.com', `http://127.0.0.1:${ port }` ), init )
	);
} );

afterEach( async () => {
	vi.unstubAllGlobals();
	server.closeAllConnections();
	server.close();
	await once( server, 'close' );
} );

it( 'reads tool steps from A2A data parts without retaining withheld details', async () => {
	const call = {
		id: 'call',
		type: 'tool_call',
		created_at: '2026-12-22 21:30:18',
		payload: {
			tool_call_id: 'pair',
			tool_name: 'wp_cli',
			label: 'Check menu',
			parameters: { command: 'wp menu list' },
		},
		metadata: { _agents_chat_run_id: 'run' },
	};
	const result = {
		...call,
		id: 'result',
		type: 'tool_result',
		content: 'secret',
		payload: { ...call.payload, success: false },
		metadata: { ...call.metadata, details_withheld: true },
	};
	reply = {
		body: {
			result: {
				tasks: [
					{
						contextId: 'chat',
						status: { state: 'completed' },
						history: [ call, result ].map( ( data ) => ( {
							messageId: data.id,
							role: 'agent',
							parts: [ { kind: 'data', data } ],
						} ) ),
					},
				],
			},
		},
	};
	const { messages } = await wpcomSites.conversations!.get( config, 123, 'site-agent', 'chat' );
	expect( messages[ 0 ] ).toMatchObject( {
		id: 'call',
		runId: 'run',
		createdAt: '2026-12-22T21:30:18Z',
		step: { callId: 'pair', input: { command: 'wp menu list' } },
	} );
	expect( messages[ 1 ] ).toMatchObject( {
		id: 'result',
		text: '',
		step: { callId: 'pair', success: false, withheld: true },
	} );
	expect( messages[ 1 ].step ).not.toHaveProperty( 'input' );
	expect( messages[ 1 ].step ).not.toHaveProperty( 'output' );
} );

it( 'reads a WordPress.com site’s conversations', async () => {
	const task = {
		kind: 'task',
		id: 'u1-abc',
		contextId: 'u1-abc',
		status: { state: 'completed', timestamp: '2026-12-22T21:30:18+00:00' },
		metadata: { title: 'Spring menu', source: 'telegram', messageCount: 1 },
	};
	const named = ( id: string, title: string | null, channel: object | null ) => ( {
		...task,
		contextId: id,
		metadata: { title, channel },
	} );
	const tasks = [
		task,
		named( 'channel', null, { id: '42', name: 'Kitchen' } ),
		named( 'both', 'Spring menu', { name: 'Kitchen' } ),
		named( 'unnamed', 'Spring menu', { name: null } ),
		named( 'direct', 'Spring menu', null ),
	];
	reply = { body: { result: { tasks } } };
	const list = await wpcomSites.conversations!.list( config, 123, 'site-agent' );
	expect( list[ 0 ] ).toEqual( {
		id: 'u1-abc',
		title: 'Spring menu',
		updatedAt: '2026-12-22T21:30:18+00:00',
	} );
	expect( list[ 1 ].channelId ).toBe( '42' );
	expect( list.slice( 1 ).map( ( { title } ) => title ) ).toEqual( [
		'Kitchen',
		'Kitchen',
		'Spring menu',
		'Spring menu',
	] );

	const history = [
		{ messageId: 'm1', role: 'user', parts: [ { kind: 'text', text: 'Hello' } ], metadata: null },
	];
	const metadata = { ...task.metadata, activeAgents: [ 'franklin' ], nextAgents: [ 'ledger' ] };
	reply = { body: { result: { tasks: [ { ...task, metadata, history } ] } } };
	await expect(
		wpcomSites.conversations!.get( config, 123, 'site-agent', 'u1-abc' )
	).resolves.toEqual( {
		id: 'u1-abc',
		updatedAt: '2026-12-22T21:30:18+00:00',
		activeAgents: [ 'franklin' ],
		nextAgents: [ 'ledger' ],
		messages: [ { id: 'm1', role: 'user', text: 'Hello', author: undefined, agent: undefined } ],
	} );

	for ( const { path, headers } of requests ) {
		expect( path ).toBe( '/wpcom/v2/sites/123/ai/agent/site-agent' );
		expect( headers.authorization ).toBe( 'Bearer secret' );
		expect( headers ).not.toHaveProperty( 'a2a-version' );
	}
	expect( requests[ 1 ].body ).toMatchObject( {
		method: 'ListTasks',
		params: { contextId: 'u1-abc', historyLength: 100 },
	} );
} );

it( 'reads waits and plain activity from A2A, and distinguishes offline from queued runs', async () => {
	const waiting = {
		agent: 'ledger',
		wait_id: 'wait-1',
		wake_at: '2027-01-02T13:45:00Z',
		reason: 'Review five fixes',
	};
	const activity = {
		agent: 'site-agent',
		run_id: 'run-1',
		label: '<b>Reading the bridge code</b>',
	};
	reply = ( body ) => ( {
		body: {
			result: {
				tasks: ( body as { params: { status?: string } } ).params.status
					? [
							{ id: 'queued', contextId: 'chat', status: { state: 'TASK_STATE_SUBMITTED' } },
							{
								id: 'offline',
								contextId: 'chat',
								status: { state: 'TASK_STATE_SUBMITTED', message: { messageId: 'offline-status' } },
							},
					  ]
					: [
							{
								contextId: 'chat',
								status: { state: 'completed' },
								metadata: {
									activeAgents: [ 'site-agent' ],
									waitingAgents: [ waiting, { ...waiting, wake_at: 'tomorrow' } ],
									activity: [ activity, null ],
								},
							},
					  ],
			},
		},
	} );
	const status = {
		activeAgents: [ 'site-agent' ],
		waitingAgents: [ waiting ],
		activity: [ activity ],
	};
	await expect(
		wpcomSites.conversations!.list( config, 123, 'site-agent' )
	).resolves.toMatchObject( [ status ] );
	await expect(
		wpcomSites.conversations!.get( config, 123, 'site-agent', 'chat' )
	).resolves.toMatchObject( {
		...status,
		offlineAgents: [ 'site-agent' ],
		messages: [],
	} );
	expect( requests ).toHaveLength( 3 );
} );

it( 'posts an idempotent wait action and treats a missing wait as gone', async () => {
	const input = {
		session_id: 'chat',
		agent: 'ledger',
		wait_id: 'wait-1',
		action: 'cancel',
		request_id: 'request-1',
	};
	const request = () => wpcomSites.action!( config, 'requestChatWait', { site: '123', ...input } );
	reply = { body: { code: 200, body: { accepted: true } } };
	await expect( request() ).resolves.toBe( 'accepted' );
	reply = { body: { code: 404, body: { code: 'agents_chat_wait_not_found' } } };
	await expect( request() ).resolves.toBe( 'gone' );
	expect( requests ).toHaveLength( 2 );
	for ( const call of requests ) {
		expect( call.method ).toBe( 'POST' );
		expect( call.path ).toContain( '/jetpack-blogs/' );
		expect( JSON.parse( ( call.body as { body: string } ).body ).input ).toEqual( input );
	}
} );

it( 'reads file-only turns and ignores unsafe file URLs in site chat history', async () => {
	const url = 'https://example.test/wp-content/uploads/menu.csv';
	reply = {
		body: {
			result: {
				tasks: [
					{
						contextId: 'direct',
						status: { state: 'completed' },
						history: [
							{
								messageId: 'sent',
								role: 'user',
								parts: [
									{ kind: 'file', file: { uri: url, name: 'menu.csv', mimeType: 'text/csv' } },
								],
							},
							{
								messageId: 'reply',
								role: 'agent',
								parts: [
									{ url, filename: 'reply.csv', mediaType: 'text/csv' },
									{ url: 'data:text/plain,hello' },
								],
							},
						],
					},
				],
			},
		},
	};
	await expect(
		wpcomSites.conversations!.get( config, 123, 'site-agent', 'direct' )
	).resolves.toMatchObject( {
		messages: [
			{
				id: 'sent',
				role: 'user',
				text: '',
				files: [ { url, filename: 'menu.csv', mediaType: 'text/csv' } ],
			},
			{
				id: 'reply',
				role: 'assistant',
				text: '',
				files: [ { url, filename: 'reply.csv', mediaType: 'text/csv' } ],
			},
		],
	} );
} );

it( 'lists a reply only for completed direct chats ending in bot text', async () => {
	const task = {
		contextId: 'direct',
		status: { state: 'completed', timestamp: '2026-12-22T21:30:18+00:00' },
		history: [
			{ messageId: 'reply', role: 'agent', parts: [ { kind: 'text', text: 'Build ready.' } ] },
		],
	};
	reply = {
		body: {
			result: {
				tasks: [
					task,
					{ ...task, contextId: 'own', history: [ { ...task.history[ 0 ], role: 'user' } ] },
					{ ...task, contextId: 'working', status: { ...task.status, state: 'working' } },
					{ ...task, contextId: 'queued', metadata: { nextAgents: [ 'ledger' ] } },
					{ ...task, contextId: 'channel', metadata: { channel: { id: '42' } } },
					{
						...task,
						contextId: 'progress',
						history: [
							{ ...task.history[ 0 ], parts: [ { kind: 'progress', text: 'Building…' } ] },
						],
					},
					{
						...task,
						contextId: 'tool',
						history: [ { ...task.history[ 0 ], parts: [ { kind: 'data', data: {} } ] } ],
					},
				],
			},
		},
	};
	const list = await wpcomSites.conversations!.list( config, 123, 'ledger' );
	expect( list.filter( ( row ) => row.finishedReply ).map( ( row ) => row.id ) ).toEqual( [
		'direct',
	] );
	expect( list[ 0 ].finishedReply ).toMatchObject( {
		messageId: 'reply',
		createdAt: '2026-12-22T21:30:18.000Z',
		preview: 'Build ready.',
	} );
	expect( requests[ 0 ].body ).toMatchObject( {
		method: 'ListTasks',
		params: { historyLength: 1 },
	} );
} );

it( 'names the agents a site lets the user chat with', async () => {
	const agents = [ { slug: 'ledger', label: 'Ledger', human_facing: false } ];
	reply = { body: { code: 200, body: { data: { agents } } } };
	await expect( wpcomSites.conversations!.agents!( config, 123 ) ).resolves.toEqual( [
		{ id: 'ledger', name: 'Ledger' },
	] );
	reply = { body: { code: 200, body: { data: { agents: [] } } } };
	await expect( wpcomSites.conversations!.agents!( config, 123 ) ).resolves.toEqual( [] );
	reply = { body: { code: 404, body: { code: 'rest_no_route' } } };
	await expect( wpcomSites.conversations!.agents!( config, 123 ) ).resolves.toBeNull();
} );

it( 'lists nothing for a site without the method, and fails when the site can’t be read', async () => {
	reply = { status: 404, body: { error: { code: -32601, message: 'Method not found' } } };
	await expect( wpcomSites.conversations!.list( config, 123, 'site-agent' ) ).resolves.toEqual(
		[]
	);
	reply = { status: 403, body: {} };
	await expect( wpcomSites.conversations!.list( config, 123, 'site-agent' ) ).resolves.toEqual(
		[]
	);
	reply = { status: 500, body: {} };
	await expect( wpcomSites.conversations!.list( config, 123, 'site-agent' ) ).rejects.toThrow(
		'could not load'
	);
} );

it( 'tells a conversation the person may not read from one that can’t load', async () => {
	const read = () =>
		wpcomSites.action!( config, 'readChannelConversation', { site: '123', conversation: 'main' } );
	reply = {
		body: { code: 403, body: { code: 'agents_conversation_session_owner_forbidden' } },
	};
	await expect( read() ).resolves.toBeNull();
	reply = { body: { code: 500, body: {} } };
	await expect( read() ).rejects.toThrow();
} );

it( 'lists followed threads and all pages of threads shared outside readable channels', async () => {
	const channel = ( id: number, connector: string ) => ( {
		id,
		connector,
		name: `Channel ${ id }`,
		main_session_id: 'main',
		main_activity_gmt: '2026-12-22 21:30:18',
		viewer_access: { member: 'user:5', can_update: false, can_delete: true, can_leave: true },
	} );
	reply = ( body ) => {
		const { path, body: json } = body as { path: string; body: string };
		const { input } = JSON.parse( json );
		if ( path.endsWith( '/list-channels/run/' ) ) {
			return {
				body: {
					body:
						input.cursor === 0
							? { channels: [ channel( 1, 'slack' ), channel( 2, '' ) ], next_cursor: 100 }
							: { channels: [ channel( 3, 'discord' ) ], next_cursor: null },
				},
			};
		}
		if ( input.added_only ) {
			const row = ( session_id: string, owner_key = '55' ) => ( {
				session_id,
				title: `Shared ${ session_id }`,
				last_activity_at: '2026-12-22 21:30:18',
				owner_type: 'channel',
				owner_key,
			} );
			const sessions =
				input.offset === 0
					? [
							...Array.from( { length: 99 }, ( _, i ) => row( `readable-${ i }`, '2' ) ),
							row( 'first' ),
					  ]
					: [ row( 'first' ), row( 'second' ) ];
			return { body: { body: { sessions } } };
		}
		return {
			body: {
				body: {
					sessions: [
						{
							session_id: 'thread',
							title: 'Lunch',
							last_activity_at: '2026-12-22 21:30:18',
							is_following: true,
							viewer_access: { member: 'user:5', can_leave: true },
							last_message: {
								role: 'assistant',
								author: { agent_slug: 'helper' },
								preview: 'Ready.',
								created_gmt: '2026-12-22 21:30:18',
								message_id: 'reply',
							},
							active_agents: [],
							next_agents: [],
						},
						{ session_id: 'left', title: 'Left', is_following: false },
						{ session_id: 'main', title: 'Main' },
					],
				},
			},
		};
	};
	await expect( wpcomSites.action!( config, 'listChannels', { site: '123' } ) ).resolves.toEqual( {
		channels: [
			{
				id: '2',
				name: 'Channel 2',
				access: { canUpdate: false, canDelete: true, viewer: 'user:5' },
				mainConversationId: 'main',
				mainActivityAt: '2026-12-22T21:30:18Z',
				threads: [
					{
						id: 'thread',
						title: 'Lunch',
						updatedAt: '2026-12-22T21:30:18Z',
						access: { viewer: 'user:5' },
						activeAgents: [],
						nextAgents: [],
						finishedReply: {
							messageId: 'reply',
							createdAt: '2026-12-22T21:30:18Z',
							preview: 'Ready.',
							agentId: 'helper',
						},
						lastMessage: {
							role: 'assistant',
							agent: 'helper',
							preview: 'Ready.',
							createdAt: '2026-12-22T21:30:18Z',
						},
					},
				],
			},
		],
		addedThreads: [ 'first', 'second' ].map( ( id ) => ( {
			id,
			title: `Shared ${ id }`,
			updatedAt: '2026-12-22T21:30:18Z',
			channelId: '55',
		} ) ),
	} );
	expect(
		requests.map( ( { method, body } ) => {
			const request = body as { path: string; body: string };
			return [ method, request.path.split( '/' ).at( -3 ), JSON.parse( request.body ).input ];
		} )
	).toEqual( [
		[ 'POST', 'list-channels', { cursor: 0, limit: 100 } ],
		[ 'POST', 'list-channels', { cursor: 100, limit: 100 } ],
		[
			'POST',
			'list-conversation-sessions',
			{ session_owner: { type: 'channel', key: '2' }, followed_only: true, limit: 100 },
		],
		[ 'POST', 'list-conversation-sessions', { added_only: true, limit: 100, offset: 0 } ],
		[ 'POST', 'list-conversation-sessions', { added_only: true, limit: 100, offset: 100 } ],
	] );
} );

it.each( [
	{
		scenario: 'returns private chats on an older site',
		result: {
			body: {
				body: {
					sessions: [
						{ session_id: 'private', title: 'Private chat', owner_type: 'user', owner_key: '1' },
					],
				},
			},
		},
	},
	{ scenario: 'fails', result: { status: 500, body: {} } },
] )(
	'keeps the channels without adding rows when the shared threads request $scenario',
	async ( { result } ) => {
		reply = ( body ) => {
			const { path, body: json } = body as { path: string; body: string };
			if ( path.endsWith( '/list-channels/run/' ) ) {
				return {
					body: {
						body: {
							channels: [ { id: 2, connector: '', name: 'Kitchen', main_session_id: 'main' } ],
							next_cursor: null,
						},
					},
				};
			}
			return JSON.parse( json ).input.added_only ? result : { body: { body: { sessions: [] } } };
		};
		await expect( wpcomSites.action!( config, 'listChannels', { site: '123' } ) ).resolves.toEqual(
			{
				channels: [ { id: '2', name: 'Kitchen', mainConversationId: 'main', threads: [] } ],
				addedThreads: [],
			}
		);
	}
);

it.each( [
	{ result: 'unsupported', body: { code: 'rest_ability_not_found' } },
	{ result: 'unsupported', body: { error: 'agents_channel_store_unavailable' } },
	{
		result: 'unsupported',
		body: { channels: [ { id: 1, connector: '', name: 'Old' } ], next_cursor: null },
	},
	{ result: 'refused', body: { code: 'ability_invalid_permissions' } },
	{ result: 'failed', body: {} },
] )( 'reports a $result channel list', async ( { result, body } ) => {
	reply = { body: { body } };
	const listing = wpcomSites.action!( config, 'listChannels', { site: '123' } );
	if ( result === 'failed' ) await expect( listing ).rejects.toThrow();
	else await expect( listing ).resolves.toBeNull();
} );

const sent = ( id: string, run_id: string ) => ( {
	id,
	role: 'system',
	content: 'Sent a message to another conversation.',
	metadata: { sent: { session_id: 'office', message_id: `to-${ id }`, run_id, agent: 'franklin' } },
} );

it.each( [
	{
		action: 'openChannel',
		ability: 'create-conversation-session',
		input: { site: '123', channel: '42' } as Record< string, string >,
		params: { session_owner: { type: 'channel', key: '42' }, main: true },
		session: { session_id: 'main' },
		expected: { id: 'main' },
	},
	{
		action: 'readChannelConversation',
		ability: 'get-conversation-session',
		input: { site: '123', conversation: 'main' } as Record< string, string >,
		params: { session_id: 'main', limit: 100 },
		session: {
			session_id: 'main',
			is_main: true,
			viewer: 'user:17',
			active_agents: [ 'franklin' ],
			next_agents: [ 'ledger' ],
			owner_type: 'channel',
			owner_key: '42',
			title: '',
			agent_slug: '',
			message_count: 1,
			next_cursor: null,
			messages: [
				{
					id: 'm1',
					role: 'user',
					content: 'Hello',
					metadata: {
						author_id: '17',
						author_display_name: 'Ana',
						origin: { agent: 'franklin', session_id: 'office', run_id: 'r1' },
					},
					thread: {
						session_id: 'thread',
						title: 'Lunch',
						message_count: 2,
						last_activity_at: '2026-12-22 21:30:18',
					},
				},
				sent( 's1', 'r2' ),
				sent( 's2', 'r3' ),
				{
					id: 'm2',
					role: 'assistant',
					content: 'I asked Ledger.',
					metadata: { agent_slug: 'franklin', _agents_chat_run_id: 'r2' },
				},
			],
		},
		expected: {
			id: 'main',
			isMain: true,
			viewer: 'user:17',
			activeAgents: [ 'franklin' ],
			nextAgents: [ 'ledger' ],
			channelId: '42',
			messages: [
				{
					id: 'm1',
					role: 'user',
					text: 'Hello',
					author: 'Ana',
					authorId: '17',
					sentFrom: { conversationId: 'office', runId: 'r1' },
					thread: {
						id: 'thread',
						title: 'Lunch',
						messageCount: 2,
						updatedAt: '2026-12-22T21:30:18Z',
					},
					// That turn hasn't answered.
					sentTo: [
						{
							id: 's2',
							conversationId: 'office',
							messageId: 'to-s2',
							runId: 'r3',
							agent: 'franklin',
						},
					],
				},
				{ id: 'm2', runId: 'r2', sentTo: [ { id: 's1', messageId: 'to-s1' } ] },
			],
		},
	},
] )(
	'runs $ability against the site',
	async ( { action, ability, input, params, session, expected } ) => {
		reply = { body: { body: { session } } };
		await expect( wpcomSites.action!( config, action, input ) ).resolves.toMatchObject( expected );
		expect( requests[ 0 ] ).toMatchObject( {
			method: 'POST',
			body: {
				path: `/wp-abilities/v1/abilities/agents/${ ability }/run/`,
				body: JSON.stringify( { input: params } ),
			},
		} );
	}
);

it.each( [
	{
		action: 'listChannelThreads',
		ability: 'list-conversation-sessions',
		input: { channel: '42', offset: '30' } as Record< string, string >,
		params: { session_owner: { type: 'channel', key: '42' }, limit: 30, offset: 30 },
		body: {
			sessions: [
				{
					session_id: 'lunch',
					title: 'Lunch',
					message_count: 0,
					last_activity_at: '2026-12-22 21:30:18',
					is_following: true,
				},
				{ session_id: 'dinner', title: 'Dinner', message_count: null, is_following: false },
			],
		},
		expected: {
			threads: [
				{
					id: 'lunch',
					title: 'Lunch',
					messageCount: 0,
					updatedAt: '2026-12-22T21:30:18Z',
					joined: true,
				},
				{ id: 'dinner', title: 'Dinner', joined: false },
			],
			nextOffset: null,
		},
	},
	...[ true, false ].map( ( joined ) => ( {
		action: 'setThreadJoined',
		ability: 'set-thread-following',
		input: { conversation: 'lunch', joined: String( joined ) } as Record< string, string >,
		params: { session_id: 'lunch', following: joined },
		body: { is_following: joined },
		expected: { joined },
	} ) ),
] )(
	'posts $action using the thread ability contract',
	async ( { action, ability, input, params, body, expected } ) => {
		reply = { body: { body } };
		await expect(
			wpcomSites.action!( config, action, { site: '123', ...input } )
		).resolves.toEqual( expected );
		expect( requests[ 0 ] ).toMatchObject( {
			method: 'POST',
			body: {
				path: `/wp-abilities/v1/abilities/agents/${ ability }/run/`,
				body: JSON.stringify( { input: params } ),
			},
		} );
	}
);

it( 'parses the same optional reply preview and participants on messages and in the thread list', async () => {
	const thread = {
		session_id: 'lunch',
		title: 'Lunch',
		origin_item_id: 'm1',
		message_count: 2,
		waiting_agents: [ { agent: 'baker', wait_id: 'review', wake_at: '2026-12-23T14:30:00Z' } ],
		activity: [ { agent: 'scout', run_id: 'run-1', label: 'Checking **links**' } ],
		last_message: {
			role: 'user',
			author: { author_id: 17, author_display_name: 'Dana' },
			preview: 'Yes',
			created_gmt: '2026-12-22 21:30:18',
		},
		participants: [
			{ author_id: 17, author_display_name: 'Dana' },
			{ agent_slug: 'baker', author_display_name: 'Baker' },
		],
	};
	const expected = {
		id: 'lunch',
		title: 'Lunch',
		originMessageId: 'm1',
		messageCount: 2,
		waitingAgents: [ { agent: 'baker', wait_id: 'review', wake_at: '2026-12-23T14:30:00Z' } ],
		activity: [ { agent: 'scout', run_id: 'run-1', label: 'Checking **links**' } ],
		lastMessage: {
			role: 'user',
			author: 'Dana',
			authorId: '17',
			preview: 'Yes',
			createdAt: '2026-12-22T21:30:18Z',
		},
		participants: [
			{ type: 'person', id: '17', name: 'Dana' },
			{ type: 'bot', id: 'baker', name: 'Baker' },
		],
	};
	reply = {
		body: {
			body: { sessions: [ thread, { ...thread, session_id: 'empty', last_message: null } ] },
		},
	};
	await expect(
		wpcomSites.action!( config, 'listChannelThreads', { site: '123', channel: '42' } )
	).resolves.toMatchObject( {
		threads: [
			{ ...expected, joined: false },
			{ id: 'empty', lastMessage: null },
		],
		nextOffset: null,
	} );
	reply = {
		body: {
			body: {
				session: {
					session_id: 'main',
					title: '',
					owner_type: 'channel',
					owner_key: '42',
					agent_slug: '',
					message_count: 1,
					next_cursor: null,
					messages: [ { id: 'm1', role: 'user', content: 'Lunch?', thread } ],
				},
			},
		},
	};
	await expect(
		wpcomSites.action!( config, 'readChannelConversation', { site: '123', conversation: 'main' } )
	).resolves.toMatchObject( {
		messages: [ { id: 'm1', thread: expected } ],
	} );
} );

it( 'reads personal bot steps through the native session ability', async () => {
	reply = {
		body: {
			body: {
				session: {
					session_id: 'personal',
					title: '',
					messages: [
						{
							id: 'step',
							role: 'tool',
							type: 'tool_call',
							payload: { tool_call_id: 'read', label: 'Read the menu' },
							metadata: { _agents_chat_run_id: 'work' },
						},
						{
							id: 'reply',
							role: 'assistant',
							content: 'The menu is live.',
							metadata: { _agents_chat_run_id: 'work' },
						},
					],
				},
			},
		},
	};
	const status = await wpcomSites.action!( config, 'readBotChatStatus', {
		site: '123',
		conversation: 'personal',
		agent: 'site-agent',
		steps: 'true',
	} );
	expect( status ).toMatchObject( {
		messages: [
			{ id: 'step', runId: 'work', step: { kind: 'call', callId: 'read', label: 'Read the menu' } },
			{ id: 'reply', runId: 'work', text: 'The menu is live.' },
		],
	} );
} );

it( 'reads a long channel’s latest messages, then the ones before them', async () => {
	const all = Array.from( { length: 250 }, ( _, index ) => ( {
		id: `m${ index }`,
		role: 'user',
		content: `Message ${ index }`,
		...( index > 0 &&
			index < 249 && {
				role: 'tool',
				type: 'tool_result',
				payload: { tool_call_id: `c${ index }`, success: true },
			} ),
	} ) );
	reply = ( body ) => {
		const { cursor = 0, limit } = JSON.parse( ( body as { body: string } ).body ).input;
		const end = cursor + limit;
		const session = {
			session_id: 'main',
			owner_type: 'channel',
			owner_key: '42',
			title: '',
			agent_slug: '',
			message_count: all.length,
			next_cursor: end < all.length ? end : null,
			messages: all.slice( cursor, end ),
		};
		return { body: { body: { session } } };
	};
	const read = async ( before?: number ) => {
		const { messages, earlier } = ( await wpcomSites.action!( config, 'readChannelConversation', {
			site: '123',
			conversation: 'main',
			...( before && { before: String( before ) } ),
		} ) ) as SiteConversation;
		return [ messages[ 0 ].id, messages.at( -1 )!.id, earlier ];
	};
	expect( await read() ).toEqual( [ 'm150', 'm249', 150 ] );
	expect( await read( 150 ) ).toEqual( [ 'm50', 'm149', 50 ] );
	expect( await read( 50 ) ).toEqual( [ 'm0', 'm49', undefined ] );
} );

it.each( [
	'ftp://example.test',
	'https://user:pass@example.test',
	'https://example.test/?',
	'https://example.test/#',
] )( 'rejects an invalid channel site address: %s', async ( site_url ) => {
	await expect(
		wpcomSites.action!( config, 'updateChannel', { site: '123', channel: '42', site_url } )
	).rejects.toThrow( 'Enter a valid site address.' );
	expect( requests ).toHaveLength( 0 );
} );

it( 'keeps the thread origin when the latest replies no longer include it', async () => {
	reply = ( body ) => {
		const { cursor } = JSON.parse( ( body as { body: string } ).body ).input;
		return {
			body: {
				body: {
					session: {
						session_id: 'lunch',
						title: '',
						owner_type: 'channel',
						owner_key: '42',
						agent_slug: '',
						parent_session_id: 'main',
						origin_item_id: 'm1',
						message_count: 101,
						next_cursor: cursor ? null : 100,
						messages: cursor
							? [ { id: 'm2', role: 'user', content: 'Yes' } ]
							: [
									{
										id: 'm1',
										role: 'user',
										content: 'Lunch?',
										metadata: { author_display_name: 'Sam' },
									},
							  ],
					},
				},
			},
		};
	};
	await expect(
		wpcomSites.action!( config, 'readChannelConversation', { site: '123', conversation: 'lunch' } )
	).resolves.toMatchObject( {
		earlier: 1,
		origin: {
			conversationId: 'main',
			replyCount: 100,
			message: { id: 'm1', text: 'Lunch?', author: 'Sam' },
		},
		messages: [ { id: 'm2', text: 'Yes' } ],
	} );
} );

it.each( [
	{
		action: 'createChannel',
		ability: 'create-channel',
		values: {
			name: '  Kitchen ',
			visibility: 'site',
			threads: 'existing-only',
			site_url: 'https://EXAMPLE.test/Shop/',
		},
		input: {
			name: 'Kitchen',
			visibility: 'site',
			threads: 'existing-only',
			site_url: 'https://example.test/Shop',
		},
		result: {
			channel: {
				id: 42,
				connector: '',
				name: 'Kitchen',
				main_session_id: null,
				visibility: 'site',
				threads: 'existing-only',
				effective_threads: 'existing-only',
				site_url: 'https://example.test/Shop',
			},
		},
		output: {
			id: '42',
			name: 'Kitchen',
			mainConversationId: null,
			visibility: 'site',
			botReplies: 'existing-only',
			effectiveBotReplies: 'existing-only',
			siteUrl: 'https://example.test/Shop',
		},
	},
	{
		action: 'updateChannel',
		ability: 'update-channel',
		values: { channel: '42', threads: 'null', site_url: 'null' },
		input: { id: 42, threads: null, site_url: null },
		result: {
			channel: {
				id: 42,
				connector: '',
				name: 'Kitchen',
				main_session_id: 'main',
				visibility: 'site',
				threads: null,
				effective_threads: 'none',
				site_url: null,
			},
		},
		output: {
			id: '42',
			name: 'Kitchen',
			mainConversationId: 'main',
			visibility: 'site',
			botReplies: null,
			effectiveBotReplies: 'none',
			siteUrl: null,
		},
	},
	{
		action: 'deleteChannel',
		ability: 'delete-channel',
		values: { channel: '42' },
		input: { id: 42 },
		result: { deleted: true },
		output: { deleted: true },
	},
	{
		action: 'postChannelMessage',
		ability: 'chat',
		values: { conversation: 'main', text: 'Hi', mentions: '[{"type":"user","id":"5"}]' },
		input: { session_id: 'main', message: 'Hi', mentions: [ { type: 'user', id: '5' } ] },
		result: { session_id: 'main', reply: '' },
		output: true,
	},
	{
		action: 'startChannelThread',
		ability: 'create-conversation-session',
		values: { conversation: 'main', message: 'm1' },
		input: { parent_session_id: 'main', origin_item_id: 'm1' },
		result: {
			session: {
				session_id: 'thread',
				title: '',
				message_count: 1,
				last_activity_at: '2026-12-22 21:30:18',
			},
		},
		output: { id: 'thread', messageCount: 1, updatedAt: '2026-12-22T21:30:18Z' },
	},
	{
		action: 'renameThread',
		ability: 'update-conversation-session-title',
		values: { conversation: 'thread', title: '  Lunch menu  ' },
		input: { session_id: 'thread', title: 'Lunch menu' },
		result: { session: { session_id: 'thread', title: 'Lunch Menu' } },
		output: { id: 'thread', title: 'Lunch Menu' },
	},
] )(
	'maps $action to the site’s POST ability',
	async ( { action, ability, values, input, result, output } ) => {
		reply = { body: { body: result } };
		await expect(
			wpcomSites.action!(
				config,
				action,
				Object.fromEntries( [ [ 'site', '123' ], ...Object.entries( values ) ] )
			)
		).resolves.toEqual( output );
		expect( requests ).toHaveLength( 1 );
		const request = requests[ 0 ].body as { path: string; body: string };
		expect( requests[ 0 ].method ).toBe( 'POST' );
		expect( request.path ).toBe( `/wp-abilities/v1/abilities/agents/${ ability }/run/` );
		expect( JSON.parse( request.body ) ).toEqual( { input } );
	}
);

it( 'sends the client context when posting to a channel', async () => {
	reply = { body: { body: { session_id: 'main', reply: '' } } };
	await expect(
		wpcomSites.action!(
			config,
			'postChannelMessage',
			{ site: '123', conversation: 'main', text: 'Hi', mentions: '[]' },
			undefined,
			{ name: 'example', label: 'Example App' }
		)
	).resolves.toBe( true );
	const request = requests[ 0 ].body as { path: string; body: string };
	expect( request.path ).toBe( '/wp-abilities/v1/abilities/agents/chat/run/' );
	expect( JSON.parse( request.body ).input ).toEqual( {
		session_id: 'main',
		message: 'Hi',
		mentions: [],
		client_context: { client_name: 'example', client_label: 'Example App' },
	} );
} );

it.each( [
	[ 'agents_channel_has_children', 409, 'Delete the sub-channels first.' ],
	[ 'agents_channel_bridged', 400, 'Delete this channel on the platform it belongs to.' ],
	[ 'ability_invalid_permissions', 403, 'Your WordPress account can’t do this on the site.' ],
] )( 'explains why the site refused deletion (%s)', async ( code, status, message ) => {
	reply = { body: { code: status, body: { code } } };
	await expect(
		wpcomSites.action!( config, 'deleteChannel', { site: '123', channel: '42' } )
	).rejects.toThrow( message );
	expect( requests ).toHaveLength( 1 );
} );

it( 'checks who can manage a channel without needing its main chat', async () => {
	reply = { body: { body: { members: [], can_update: true } } };
	await expect(
		wpcomSites.action!( config, 'members', { site: '123', channel: '42' } )
	).resolves.toEqual( { members: [], canUpdate: true } );
	const url = new URL( requests[ 0 ].path!, 'https://example.test' );
	expect( JSON.parse( url.searchParams.get( 'query' )! ) ).toEqual( {
		input: { scope: { type: 'channel', id: '42' } },
	} );
} );

it( 'reads bot grants by GET and changes them by POST', async () => {
	const run = ( action: string ) =>
		wpcomSites.action!( config, action, { site: '123', agent: 'ledger', user_id: '5' } );
	reply = { body: { code: 200, body: { data: { users: [] } } } };
	await expect( run( 'listAgentUsers' ) ).resolves.toEqual( { people: [] } );
	expect(
		requests.map( ( { path } ) => {
			const query = new URL( path!, 'https://example.test' ).searchParams;
			expect( query.get( 'path' ) ).toContain( '/agents/list-agent-users/run/' );
			return JSON.parse( query.get( 'query' )! ).input;
		} )
	).toEqual( [ { agent: 'ledger' }, { agent: '*' } ] );
	reply = ( body ) => ( {
		body: { code: 200, body: { data: body ? { granted: true } : { users: [] } } },
	} );
	await expect( run( 'grantAgentAccess' ) ).resolves.toEqual( { success: true } );
	reply = { body: { code: 200, body: { data: { revoked: true } } } };
	await expect( run( 'revokeAgentAccess' ) ).resolves.toEqual( { success: true } );
	expect( requests.map( ( { method } ) => method ) ).toEqual( [
		'GET',
		'GET',
		'GET',
		'POST',
		'POST',
	] );
	expect( requests[ 3 ].body ).toMatchObject( {
		path: '/wp-abilities/v1/abilities/agents/grant-agent-access/run/',
		body: JSON.stringify( { input: { agent: 'ledger', user_id: 5, role: 'operator' } } ),
	} );
	expect( requests[ 4 ].body ).toMatchObject( {
		path: '/wp-abilities/v1/abilities/agents/revoke-agent-access/run/',
		body: JSON.stringify( { input: { agent: 'ledger', user_id: 5 } } ),
	} );
} );

it( 'reads who is in a conversation, and changes when a bot answers there', async () => {
	const members = [ { member: 'user:5', name: 'Dana' } ];
	reply = { body: { code: 200, body: { data: { members, can_update: true } } } };
	const run = ( name: string, input = {} ) =>
		wpcomSites.action!( config, name, { site: '123', conversation: 'c1', ...input } );
	await expect( run( 'members' ) ).resolves.toEqual( {
		canUpdate: true,
		members: [ { type: 'person', id: '5', name: 'Dana' } ],
	} );
	reply = { body: { code: 200, body: { data: { success: true } } } };
	const change = { bot: 'ledger', policy: '{"respond":"never"}' };
	await expect( run( 'updateMember', change ) ).resolves.toEqual( { success: true } );
	reply = {
		body: { code: 403, body: { error: 'ability_invalid_permissions', data: { status: 403 } } },
	};
	await expect( run( 'updateMember', change ) ).rejects.toThrow( 'can’t do this' );
	expect( requests.map( ( { method } ) => method ) ).toEqual( [ 'GET', 'POST', 'POST' ] );
} );

const question = {
	text: 'Which site?',
	choices: [ { label: 'Staging', description: 'Test here' } ],
	multiple: false,
	allow_text: true,
	max_files: 1,
	state: 'open',
};

it( 'reads questions and answer references from chat history and ignores malformed questions', async () => {
	reply = {
		body: {
			result: {
				tasks: [
					{
						contextId: 'direct',
						status: {},
						history: [
							{
								messageId: 'q',
								role: 'agent',
								taskId: 'direct',
								parts: [],
								metadata: { input_required: question },
							},
							{
								messageId: 'answer',
								role: 'user',
								parts: [ { text: 'Staging' } ],
								metadata: { answer_to: 'q' },
							},
							{
								messageId: 'bad',
								role: 'agent',
								parts: [ { text: 'Fallback' } ],
								metadata: { input_required: { ...question, multiple: 'yes' } },
							},
						],
					},
				],
			},
		},
	};
	const result = await wpcomSites.conversations!.get( config, 123, 'ledger', 'direct' );
	expect(
		result.messages.map( ( { id, question, answerTo, text } ) => [ id, question, answerTo, text ] )
	).toEqual( [
		[ 'q', question, undefined, '' ],
		[ 'answer', undefined, 'q', 'Staging' ],
		[ 'bad', undefined, undefined, 'Fallback' ],
	] );
} );

it( 'uses the run already in a channel thread transcript when answering', async () => {
	const task = { id: 'asking-run', contextId: 'thread', status: { state: 'TASK_STATE_WORKING' } };
	reply = ( body ) =>
		( body as { method?: string } ).method === 'SendMessage'
			? { status: 202, body: { result: { task } } }
			: {
					body: {
						code: 200,
						body: {
							session: {
								session_id: 'thread',
								owner_type: 'channel',
								owner_key: '42',
								title: '',
								agent_slug: '',
								message_count: 1,
								next_cursor: null,
								viewer: 'user:17',
								messages: [
									{
										id: 'q',
										role: 'assistant',
										metadata: {
											input_required: question,
											_agents_chat_run_id: task.id,
											agent_slug: 'ledger',
										},
									},
								],
							},
						},
					},
			  };
	const result = ( await wpcomSites.action!( config, 'readChannelConversation', {
		site: '123',
		conversation: 'thread',
	} ) ) as SiteConversation;
	const [ message ] = result.messages;
	expect( message ).toMatchObject( {
		id: 'q',
		agent: 'ledger',
		question: { ...question, taskId: task.id },
	} );
	const file = {
		url: 'https://example.test/menu.csv',
		filename: 'menu.csv',
		mediaType: 'text/csv',
	};
	const ai = await wpcomSites.agent!( config, 123, {
		agentId: 'ledger',
		sessionId: result.id,
		files: [ file ],
		answer: { messageId: message.id, taskId: message.question?.taskId },
	} );
	const output = await ai.stream!(
		ai.model,
		normalizeContext( {
			messages: [ { role: 'user', content: 'Staging', timestamp: 0 } ],
		} )
	).result();
	expect( output.stopReason ).toBe( 'stop' );
	expect( requests.map( ( { body } ) => ( body as { method?: string } ).method ) ).toEqual( [
		undefined,
		'SendMessage',
	] );
	expect( requests[ 1 ].body ).toMatchObject( {
		params: {
			message: {
				contextId: 'thread',
				taskId: 'asking-run',
				metadata: { answer_to: 'q' },
				parts: [ { text: 'Staging' }, file ],
			},
		},
	} );
} );

it( 'finds the matching waiting task and reports when the question closes before sending', async () => {
	reply = ( body ) =>
		( body as { method: string } ).method === 'ListTasks'
			? {
					body: {
						result: {
							tasks: [ 'other', 'q' ].map( ( messageId ) => ( {
								id: `run-${ messageId }`,
								contextId: 'direct',
								status: {
									state: 'TASK_STATE_INPUT_REQUIRED',
									message: { messageId, taskId: `run-${ messageId }` },
								},
							} ) ),
						},
					},
			  }
			: { body: { error: { code: -32004, message: 'Unsupported operation' } } };
	const ai = await wpcomSites.agent!( config, 123, {
		agentId: 'ledger',
		sessionId: 'direct',
		answer: { messageId: 'q' },
	} );
	const output = await ai.stream!(
		ai.model,
		normalizeContext( {
			messages: [ { role: 'user', content: 'Custom', timestamp: 0 } ],
		} )
	).result();
	expect( output.errorMessage ).toBe( 'This question is no longer open.' );
	expect( requests.map( ( { body } ) => body ) ).toMatchObject( [
		{ method: 'ListTasks', params: { contextId: 'direct', status: 'TASK_STATE_INPUT_REQUIRED' } },
		{
			method: 'SendMessage',
			params: { message: { taskId: 'run-q', metadata: { answer_to: 'q' } } },
		},
	] );
	expect( requests[ 0 ].headers[ 'a2a-version' ] ).toBe( '1.0' );
} );
