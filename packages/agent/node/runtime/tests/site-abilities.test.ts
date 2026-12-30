import fs from 'fs';
import os from 'os';
import path from 'path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { getProviderServices } from '@studio/providers/services';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createAgent } from '@studio/agent/node/agent';
import { createFakeHost } from '../../tests/fake-host';

const roots = vi.hoisted( () => ( { config: '' } ) );

vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => ( {
	...( await importOriginal< object >() ),
	getConfigDirectory: () => roots.config,
	getAiPayloadsPath: () => path.join( roots.config, 'ai-payloads' ),
} ) );

const SERVER = 'http://127.0.0.1:8080';

// What the model says next: a tool call, or the end of its reply.
type Reply = { tool: string; input: object } | string;

function sse( reply: Reply ): Response {
	const delta =
		typeof reply === 'string'
			? { content: reply }
			: {
					tool_calls: [
						{
							index: 0,
							id: `call-${ reply.tool }`,
							type: 'function',
							function: { name: reply.tool, arguments: JSON.stringify( reply.input ) },
						},
					],
			  };
	const chunks = [
		{ choices: [ { index: 0, delta: { role: 'assistant', ...delta } } ] },
		{
			choices: [
				{ index: 0, delta: {}, finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls' },
			],
		},
	];
	return new Response(
		`${ chunks
			.map( ( chunk ) => `data: ${ JSON.stringify( chunk ) }\n\n` )
			.join( '' ) }data: [DONE]\n\n`,
		{ headers: { 'Content-Type': 'text/event-stream' } }
	);
}

it( 'lets a bot find what the site’s plugins do, within its policy, and keep what it found', async () => {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-site-abilities-' ) );
	roots.config = path.join( root, 'config' );
	onTestFinished( () => {
		vi.restoreAllMocks();
		fs.rmSync( root, { recursive: true, force: true } );
	} );
	const replies: Reply[] = [
		{ tool: 'tool_search', input: { query: 'orders' } },
		{ tool: 'wpab__shop__list-orders', input: {} },
		'You have one order.',
		'Still one.',
	];
	// The tools and messages of each request to the model.
	const requests: { tools: string[]; messages: string }[] = [];
	vi.spyOn( globalThis, 'fetch' ).mockImplementation( async ( input, init ) => {
		if ( ! String( input ).endsWith( '/chat/completions' ) ) {
			return Response.json( { data: [ { id: 'tiny' } ] } );
		}
		const { tools, messages } = JSON.parse( String( init?.body ) );
		requests.push( {
			tools: tools.map( ( tool: { function: { name: string } } ) => tool.function.name ),
			messages: JSON.stringify( messages ),
		} );
		return sse( replies.shift()! );
	} );

	const runSiteTool = vi.fn( async () => ( { order: 1042 } ) );
	const session = SessionManager.inMemory( root );
	const ask = async ( prompt: string ) =>
		createAgent( { host: createFakeHost( root ) } ).runTurn( {
			prompt,
			session,
			ai: await getProviderServices( 'local-llm' ).ai!.model(
				{
					method: 'server',
					baseUrl: `${ SERVER }/v1`,
					models: [ { name: 'tiny', images: false } ],
				},
				'local-llm/tiny',
				{}
			),
			bot: {
				name: 'Ledger',
				files: [],
				toolPolicies: [ { mode: 'allow', tools: [], categories: [ 'studio-read' ] } ],
				siteTools: [ 'list-orders', 'refund-orders' ].map( ( name ) => ( {
					name: `wpab__shop__${ name }`,
					ability: `shop/${ name }`,
					label: name,
					description: `${ name }: the shop’s orders`,
					parameters: { type: 'object', properties: {} },
					readonly: name === 'list-orders',
					deferred: true,
				} ) ),
				runSiteTool,
			},
			onEvent: () => {},
		} ).result;
	await ask( 'How many orders do I have?' );
	await ask( 'And now?' );

	const [ first, second, third, nextTurn ] = requests;
	expect( first.tools ).toContain( 'tool_search' );
	expect( first.messages ).not.toContain( 'wpab__' );
	expect( first.tools.filter( ( name ) => name.startsWith( 'wpab__' ) ) ).toEqual( [] );
	expect( second.tools ).toContain( 'wpab__shop__list-orders' );
	expect( third.messages ).toContain( '1042' );
	expect( runSiteTool ).toHaveBeenCalledExactlyOnceWith(
		'wpab__shop__list-orders',
		{},
		expect.anything()
	);
	expect( nextTurn.tools ).toContain( 'wpab__shop__list-orders' );
	expect( JSON.stringify( requests ) ).not.toContain( 'refund-orders' );
} );
