// @vitest-environment node
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { json } from 'node:stream/consumers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { wpcomSites } from '../index';

const requests: { method?: string; path?: string; headers: IncomingHttpHeaders; body: unknown }[] =
	[];
let reply: { status?: number; body: object };
const server = createServer( async ( req, res ) => {
	const body = req.method === 'GET' ? undefined : await json( req );
	requests.push( { method: req.method, path: req.url, headers: req.headers, body } );
	res.writeHead( reply.status ?? 200 ).end( JSON.stringify( { jsonrpc: '2.0', ...reply.body } ) );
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
		named( 'channel', null, { name: 'Kitchen' } ),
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
	expect( list.slice( 1 ).map( ( { title } ) => title ) ).toEqual( [
		'Kitchen',
		'Kitchen',
		'Spring menu',
		'Spring menu',
	] );

	const history = [
		{ messageId: 'm1', role: 'user', parts: [ { kind: 'text', text: 'Hello' } ], metadata: null },
	];
	reply = { body: { result: { tasks: [ { ...task, history } ] } } };
	await expect(
		wpcomSites.conversations!.get( config, 123, 'site-agent', 'u1-abc' )
	).resolves.toEqual( {
		id: 'u1-abc',
		updatedAt: '2026-12-22T21:30:18+00:00',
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

it( 'names the agents a site lets the user chat with', async () => {
	const agents = [ { slug: 'ledger', label: 'Ledger', human_facing: false } ];
	reply = { body: { code: 200, body: { data: { agents } } } };
	await expect( wpcomSites.conversations!.agents!( config, 123 ) ).resolves.toEqual( [
		{ id: 'ledger', name: 'Ledger' },
	] );
	reply = { body: { code: 404, body: { code: 'rest_no_route' } } };
	await expect( wpcomSites.conversations!.agents!( config, 123 ) ).resolves.toEqual( [] );
} );

it( 'lists nothing for a site without the method, and fails when the site can’t be read', async () => {
	reply = { status: 404, body: { error: { code: -32601, message: 'Method not found' } } };
	await expect( wpcomSites.conversations!.list( config, 123, 'site-agent' ) ).resolves.toEqual(
		[]
	);
	reply = { status: 500, body: {} };
	await expect( wpcomSites.conversations!.list( config, 123, 'site-agent' ) ).rejects.toThrow(
		'could not load'
	);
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
