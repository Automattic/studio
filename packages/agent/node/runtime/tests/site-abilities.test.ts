import fs from 'fs';
import os from 'os';
import path from 'path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { getProviderServices } from '@studio/providers/services';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createAgent } from '@studio/agent/node/agent';
import { createMakeChartTool } from '@studio/agent/core/tools/make-chart';
import { createFakeHost } from '../../tests/fake-host';
import type { SiteBot } from '@studio/agent/core/system-prompt';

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

it( 'shows a home chart, respects tool policies, and defers to a site’s make_chart', async () => {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-chart-' ) );
	roots.config = path.join( root, 'config' );
	onTestFinished( () => {
		vi.restoreAllMocks();
		fs.rmSync( root, { recursive: true, force: true } );
	} );
	const chart = { labels: [ 'April', 'May' ], series: [ { values: [ 6, 8 ] } ], title: 'Visits' };
	const requested: string[][] = [];
	const offered: { function: { name: string } }[] = [];
	vi.spyOn( globalThis, 'fetch' ).mockImplementation( async ( input, init ) => {
		if ( ! String( input ).endsWith( '/chat/completions' ) ) {
			return Response.json( { data: [ { id: 'tiny' } ] } );
		}
		const { tools, messages } = JSON.parse( String( init?.body ) );
		const names = ( tools ?? [] ).map(
			( tool: { function: { name: string } } ) => tool.function.name
		);
		requested.push( names );
		offered.push( ...( tools ?? [] ) );
		return sse(
			names.includes( 'make_chart' ) &&
				! messages.some( ( message: { role: string } ) => message.role === 'tool' )
				? { tool: 'make_chart', input: chart }
				: 'Visits rose.'
		);
	} );
	const bytes = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4XcAAAAASUVORK5CYII=',
		'base64'
	);
	const renderChart = vi.fn( async () => bytes );
	const showArtifact = vi
		.fn< NonNullable< ReturnType< typeof createFakeHost >[ 'ui' ] >[ 'showArtifact' ] >()
		.mockResolvedValue( undefined );
	const host = {
		...createFakeHost( root ),
		imagesDirectory: () => root,
		ui: { showArtifact, reloadPreview: vi.fn() },
	};
	const agent = createAgent( { host } );
	const ask = async ( bot: SiteBot ) =>
		agent.runTurn( {
			prompt: 'Chart April and May visits: 6 and 8.',
			session: SessionManager.inMemory( root ),
			ai: await getProviderServices( 'local-llm' ).ai!.model(
				{
					method: 'server',
					baseUrl: `${ SERVER }/v1`,
					models: [ { name: 'tiny', images: false } ],
				},
				'local-llm/tiny',
				{}
			),
			bot,
			onEvent: () => {},
		} ).result;
	const parameters = {
		type: 'object',
		required: [ 'labels', 'series' ],
		properties: { labels: { type: 'array' }, series: { type: 'array' }, title: { type: 'string' } },
	};
	const home = {
		name: 'Ledger',
		files: [],
		charts: {
			described: { description: 'Draws a chart.', parameters },
			describe: vi.fn(),
			render: renderChart,
		},
	};
	await ask( home );
	expect( renderChart ).toHaveBeenCalledExactlyOnceWith( chart );
	expect( offered.find( ( tool ) => tool.function.name === 'make_chart' ) ).toMatchObject( {
		function: { description: expect.stringContaining( 'Draws a chart.' ), parameters },
	} );
	expect( showArtifact ).toHaveBeenCalledOnce();
	const [ widget ] = showArtifact.mock.calls[ 0 ][ 0 ].widgets;
	expect( widget ).toMatchObject( {
		type: 'media',
		widgetProps: {
			mediaKind: 'image',
			layout: 'chart',
			alt: 'Visits',
			source: { type: 'local', mimeType: 'image/png' },
		},
	} );
	const { path: file } = widget.widgetProps.source as { path: string };
	expect( fs.readFileSync( file ) ).toEqual( bytes );

	// Before it's set up, it says what it takes when asked, and that sets it up.
	const describe = vi.fn( async () => ( { description: 'Draws a chart.', parameters } ) );
	const learn = createMakeChartTool( { describe, render: renderChart } );
	const learned = await learn.handler( {}, { host, onProgress: () => {} } );
	expect( learned.content ).toEqual( [
		{ type: 'text', text: expect.stringContaining( JSON.stringify( parameters ) ) },
	] );
	expect( renderChart ).toHaveBeenCalledOnce();

	const restricted = requested.length;
	await ask( { ...home, toolPolicies: [ { mode: 'allow', tools: [ 'Read' ] } ] } );
	expect( requested[ restricted ] ).not.toContain( 'make_chart' );

	const site = requested.length;
	const runSiteTool = vi.fn( async () => ( {
		markdown: '![Visits](https://example.com/visits.png)',
	} ) );
	await ask( {
		...home,
		siteTools: [
			{
				name: 'make_chart',
				label: 'Make Chart',
				description: 'Make a site chart',
				parameters: { type: 'object' },
				readonly: true,
			},
		],
		runSiteTool,
	} );
	expect( requested[ site ].filter( ( name ) => name === 'make_chart' ) ).toHaveLength( 1 );
	expect( runSiteTool ).toHaveBeenCalledExactlyOnceWith( 'make_chart', chart, expect.anything() );
	expect( renderChart ).toHaveBeenCalledOnce();
} );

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
