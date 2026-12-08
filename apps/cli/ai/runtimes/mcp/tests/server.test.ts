// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	CLIENT_CAPABILITIES_META_KEY,
	CLIENT_INFO_META_KEY,
	InMemoryTransport,
	PROTOCOL_VERSION_META_KEY,
	type JSONRPCMessage,
} from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLocaleData, setLocaleData } from '@wordpress/i18n';
import { cliAgentHost } from 'cli/ai/host';
import { serveMcp } from 'cli/ai/runtimes/mcp';
import * as designPicker from 'cli/ai/runtimes/mcp/design-picker';
import * as tracks from 'cli/lib/tracks';

vi.mock( 'cli/lib/daemon-client' );
// The design picker page comes from the apps/mcp-ui build, which the tests do not run.
vi.mock( 'cli/ai/runtimes/mcp/design-picker', () => ( {
	MCP_APP_MIME_TYPE: 'text/html;profile=mcp-app',
	designPickerPage: vi.fn(),
} ) );
const DESIGN_PICKER_URI = 'ui://studio/design-picker-test.html';
vi.mock( 'cli/lib/i18n', () => ( { getAppLocale: async () => 'en' } ) );

const APPS = { extensions: { 'io.modelcontextprotocol/ui': {} } };

interface Listing {
	tools: {
		name: string;
		title?: string;
		description: string;
		inputSchema: { properties: Record< string, unknown > };
		outputSchema?: object;
		_meta?: unknown;
	}[];
	resources: { uri: string }[];
	skills: { frontmatter: { name: string } }[];
}

// A client as the wire sees it: on the 2025 revisions it names itself once, in `initialize`;
// on 2026-07-28 it does so in every request, unless it leaves its name out.
async function connect( revision: 'old' | 'new', name?: string, capabilities: object = {} ) {
	const [ wire, serverSide ] = InMemoryTransport.createLinkedPair();
	const connection = await serveMcp( serverSide );
	const answers = new Map< number, ( message: { result?: unknown; error?: unknown } ) => void >();
	const notices: string[] = [];
	const progress: unknown[] = [];
	// How the user answers a form the server sends on the 2025 revisions.
	let formAnswer = 'accept';
	const questions: string[] = [];
	wire.onmessage = ( message: JSONRPCMessage ) => {
		if ( 'method' in message && message.method === 'notifications/progress' ) {
			progress.push( message.params );
		} else if (
			'id' in message &&
			'method' in message &&
			message.method === 'elicitation/create'
		) {
			questions.push( ( message.params as { message: string } ).message );
			void wire.send( { jsonrpc: '2.0', id: message.id, result: { action: formAnswer } } );
		} else if ( 'method' in message ) {
			notices.push( message.method );
		} else {
			answers.get( message.id as number )?.( message );
		}
	};
	await wire.start();
	let lastId = 0;
	const envelope = {
		[ PROTOCOL_VERSION_META_KEY ]: '2026-07-28',
		...( name ? { [ CLIENT_INFO_META_KEY ]: { name, version: '1.0.0' } } : {} ),
		[ CLIENT_CAPABILITIES_META_KEY ]: capabilities,
	};
	const request = async < T >( method: string, params: Record< string, unknown > = {} ) => {
		const id = ++lastId;
		const answer = new Promise< { result?: unknown; error?: unknown } >( ( resolve ) =>
			answers.set( id, resolve )
		);
		await wire.send( {
			jsonrpc: '2.0',
			id,
			method,
			params:
				revision === 'new'
					? { ...params, _meta: { ...( params._meta as object ), ...envelope } }
					: params,
		} );
		const { result, error } = await answer;
		if ( error ) {
			throw new Error( JSON.stringify( error ) );
		}
		return result as T;
	};
	if ( revision === 'old' ) {
		await request( 'initialize', {
			protocolVersion: '2025-11-25',
			capabilities,
			clientInfo: { name, version: '1.0.0' },
		} );
		await wire.send( { jsonrpc: '2.0', method: 'notifications/initialized' } );
	}
	return {
		notices,
		request,
		progress,
		call: ( name: string, args: object, _meta?: object ) =>
			request< { content: { text: string }[]; structuredContent?: unknown } >( 'tools/call', {
				name,
				arguments: args,
				...( _meta ? { _meta } : {} ),
			} ),
		// Calls a tool that asks the user first, and answers its question. On the 2025 revisions
		// the server sends the form itself; on 2026-07-28 it answers the call with the form, and
		// the client calls again with the user's answer.
		callAndAnswer: async ( name: string, args: object, action: 'accept' | 'decline' ) => {
			formAnswer = action;
			const first = await request< {
				resultType?: string;
				inputRequests?: Record< string, { params: { message: string } } >;
				content?: { text: string }[];
			} >( 'tools/call', { name, arguments: args } );
			if ( first.resultType !== 'input_required' ) {
				return { question: questions.at( -1 ), text: first.content?.[ 0 ].text };
			}
			const [ [ key, form ] ] = Object.entries( first.inputRequests ?? {} );
			const second = await request< { content: { text: string }[] } >( 'tools/call', {
				name,
				arguments: args,
				inputResponses: { [ key ]: { action } },
			} );
			return { question: form.params.message, text: second.content[ 0 ].text };
		},
		// Calls a tool without waiting for its answer, and returns what cancels the call.
		callWithoutWaiting: ( name: string, args: object ) => {
			void request( 'tools/call', { name, arguments: args } );
			const requestId = lastId;
			return () =>
				wire.send( {
					jsonrpc: '2.0',
					method: 'notifications/cancelled',
					params: { requestId, ...( revision === 'new' ? { _meta: envelope } : {} ) },
				} );
		},
		tools: async () => ( await request< Listing >( 'tools/list' ) ).tools,
		resources: async () =>
			( await request< Listing >( 'resources/list' ) ).resources.map( ( { uri } ) => uri ),
		skills: async () =>
			( await request< Listing >( 'skills/list' ) ).skills.map(
				( skill ) => skill.frontmatter.name
			),
		close: () => connection.close(),
	};
}

let directory: string;
let sessionStart: ReturnType< typeof vi.spyOn >;

beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-mcp-server-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	vi.stubEnv( 'STUDIO_PLUGIN_ID', '' );
	vi.stubEnv( 'STUDIO_MCP_CLIENT', '' );
	vi.spyOn( os, 'homedir' ).mockReturnValue( directory );
	sessionStart = vi.spyOn( tracks, 'recordTracksEvent' ).mockResolvedValue( undefined );
	vi.mocked( designPicker.designPickerPage ).mockReturnValue( {
		uri: DESIGN_PICKER_URI,
		name: 'Design options',
		text: '<!doctype html>',
	} );
} );

afterEach( async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	await fs.rm( directory, { recursive: true, force: true } );
} );

it( 'gives the tools that people act on a title for agent apps to show', async () => {
	const client = await connect( 'new', 'some-agent' );
	const titles = new Map( ( await client.tools() ).map( ( tool ) => [ tool.name, tool.title ] ) );

	expect( titles.get( 'site_create' ) ).toBe( 'Create a site' );
	expect( titles.get( 'site_connected_remote_sites' ) ).toBe( 'List connected remote sites' );
	// The agent's own steps keep their names.
	expect( titles.get( 'studio_instructions' ) ).toBeUndefined();
	await client.close();
} );

it( "gives the titles in the user's language", async () => {
	setLocaleData( { 'Create a site': [ 'Créer un site' ] } );
	try {
		const client = await connect( 'new', 'some-agent' );
		const tools = await client.tools();
		expect( tools.find( ( tool ) => tool.name === 'site_create' )?.title ).toBe( 'Créer un site' );
		await client.close();
	} finally {
		resetLocaleData();
	}
} );

it( 'lets a client keep what a build of Studio fixes, and not the tools', async () => {
	const client = await connect( 'new', 'some-agent', APPS );
	const fresh = { ttlMs: 0, cacheScope: 'private' };

	expect( await client.request( 'server/discover' ) ).toMatchObject( {
		ttlMs: 600_000,
		cacheScope: 'private',
	} );

	// The tools change when the client asks for the skills.
	expect( await client.request( 'tools/list' ) ).toMatchObject( fresh );
	expect( ( await client.request< Listing >( 'resources/list' ) ).resources ).toHaveLength( 1 );
	expect( await client.request( 'resources/list' ) ).toMatchObject( {
		ttlMs: 600_000,
		cacheScope: 'private',
	} );
	expect( await client.request( 'resources/read', { uri: DESIGN_PICKER_URI } ) ).toMatchObject( {
		ttlMs: 86_400_000,
		cacheScope: 'private',
	} );
	await client.close();
} );

it( 'serves a page to a client that asks for it before it lists the tools', async () => {
	const apps = await connect( 'new', 'some-agent', APPS );
	const read = await apps.request< { contents: { uri: string }[] } >( 'resources/read', {
		uri: DESIGN_PICKER_URI,
	} );
	expect( read.contents[ 0 ].uri ).toBe( DESIGN_PICKER_URI );
	await apps.close();

	const plain = await connect( 'new', 'some-agent' );
	await expect( plain.request( 'resources/read', { uri: DESIGN_PICKER_URI } ) ).rejects.toThrow(
		/not found/i
	);
	await plain.close();
} );

describe.each( [ 'old', 'new' ] as const )(
	'the data of a tool on the %s protocol revisions',
	( revision ) => {
		it( 'goes to the client as text and in the shape the tool list gives', async () => {
			const client = await connect( revision, 'some-agent' );
			const tools = await client.tools();
			expect( tools.find( ( tool ) => tool.name === 'site_list' )?.outputSchema ).toMatchObject( {
				type: 'object',
				required: [ 'local', 'wordpressCom' ],
			} );
			expect( tools.find( ( tool ) => tool.name === 'site_start' )?.outputSchema ).toBeUndefined();

			const result = await client.call( 'site_list', {} );

			expect( result.structuredContent ).toEqual( {
				local: [],
				wordpressCom: { signedIn: false, sites: [] },
			} );
			expect( JSON.parse( result.content[ 0 ].text ) ).toEqual( result.structuredContent );
			await client.close();
		} );
	}
);

describe.each( [ 'old', 'new' ] as const )(
	'studio mcp on the %s protocol revisions',
	( revision ) => {
		describe( 'a tool that deletes or overwrites', () => {
			let remove: ReturnType< typeof vi.spyOn >;

			beforeEach( () => {
				vi.spyOn( cliAgentHost.sites, 'resolve' ).mockResolvedValue( {
					id: 'site-1',
					name: 'My Blog',
					path: '/sites/my-blog',
					url: 'http://localhost:8881',
				} as Awaited< ReturnType< typeof cliAgentHost.sites.resolve > > );
				remove = vi.spyOn( cliAgentHost.sites, 'delete' ).mockResolvedValue( { warnings: [] } );
			} );

			it( 'runs once the user of a client with forms approves', async () => {
				const client = await connect( revision, 'claude-code', { elicitation: {} } );

				const { question, text } = await client.callAndAnswer(
					'site_delete',
					{ nameOrPath: 'My Blog' },
					'accept'
				);

				expect( question ).toBe( 'Delete the site "My Blog" and move its files to the trash?' );
				expect( text ).toBe( 'Site "My Blog" deleted.' );
				expect( remove ).toHaveBeenCalledTimes( 1 );
				await client.close();
			} );

			it( 'does not run when the user declines', async () => {
				const client = await connect( revision, 'claude-code', { elicitation: { form: {} } } );

				const { text } = await client.callAndAnswer(
					'site_delete',
					{ nameOrPath: 'My Blog', deleteFiles: false },
					'decline'
				);

				expect( text ).toMatch( /^Not approved/ );
				expect( remove ).not.toHaveBeenCalled();
				await client.close();
			} );

			it( 'names the remote site that a push replaces', async () => {
				vi.spyOn( cliAgentHost.sync, 'connectedSites' ).mockResolvedValue( [
					{ provider: 'wpcom', site: { id: 123, name: 'Live Blog', url: 'https://example.com' } },
				] as Awaited< ReturnType< typeof cliAgentHost.sync.connectedSites > > );
				const push = vi.spyOn( cliAgentHost.sync, 'push' );
				const client = await connect( revision, 'claude-code', { elicitation: {} } );

				const { question } = await client.callAndAnswer(
					'site_push',
					{ nameOrPath: 'My Blog', remoteSite: 'https://example.com' },
					'decline'
				);

				expect( question ).toBe(
					'Push "My Blog" to Live Blog (https://example.com)? This replaces what is on the remote site.'
				);
				expect( push ).not.toHaveBeenCalled();
				await client.close();
			} );

			it( 'runs without a question for a client without forms', async () => {
				const client = await connect( revision, 'claude-code' );

				const result = await client.call( 'site_delete', { nameOrPath: 'My Blog' } );

				expect( result ).toMatchObject( { content: [ { text: 'Site "My Blog" deleted.' } ] } );
				await client.close();
			} );
		} );

		it( 'stops the work of a tool call that the client cancels', async () => {
			vi.spyOn( cliAgentHost.sites, 'resolve' ).mockResolvedValue( {
				id: 'site-1',
				name: 'Slow',
				path: '/sites/slow',
				url: 'http://localhost:8881',
			} as Awaited< ReturnType< typeof cliAgentHost.sites.resolve > > );
			let onStart: ( signal: AbortSignal ) => void = () => {};
			const started = new Promise< AbortSignal >( ( resolve ) => ( onStart = resolve ) );
			vi.spyOn( cliAgentHost.sites, 'start' ).mockImplementation(
				( _site, _onProgress, signal ) => {
					onStart( signal as AbortSignal );
					return new Promise(
						( _resolve, reject ) =>
							signal?.addEventListener( 'abort', () => reject( signal.reason ) )
					);
				}
			);
			const client = await connect( revision, 'some-agent' );

			const cancel = client.callWithoutWaiting( 'site_start', { nameOrPath: 'Slow' } );
			const signal = await started;
			expect( signal.aborted ).toBe( false );

			await cancel();
			await vi.waitFor( () => expect( signal.aborted ).toBe( true ) );
			await client.close();
		} );

		it( 'reports the progress of a tool to a client that asks for it', async () => {
			vi.spyOn( cliAgentHost.sites, 'create' ).mockImplementation(
				async ( _name, _path, onProgress ) => {
					onProgress( 'Installing WordPress…' );
					onProgress( 'Starting the site…' );
					throw new Error( 'stopped' );
				}
			);
			const client = await connect( revision, 'some-agent' );

			await client.call( 'site_create', { name: 'Quiet' } );
			expect( client.progress ).toEqual( [] );

			await client.call( 'site_create', { name: 'Loud' }, { progressToken: 'token-1' } );
			expect( client.progress ).toEqual( [
				{ progressToken: 'token-1', progress: 1, message: 'Installing WordPress…' },
				{ progressToken: 'token-1', progress: 2, message: 'Starting the site…' },
			] );
			await client.close();
		} );

		it( 'serves the tools and pages that fit the client', async () => {
			const plain = await connect( revision, 'some-agent' );
			const plainTools = await plain.tools();
			expect( plainTools[ 0 ].name ).toBe( 'studio_instructions' );
			expect( plainTools.map( ( tool ) => tool.name ) ).toContain( 'wpcom_request' );
			expect(
				plainTools.find( ( tool ) => tool.name === 'present_design_options' )?._meta
			).toBeUndefined();
			expect( await plain.resources() ).toEqual( [] );
			expect( process.env.STUDIO_MCP_CLIENT ).toBe( 'some-agent' );
			expect( sessionStart ).toHaveBeenCalledTimes( 1 );
			await plain.close();

			// Codex renders MCP Apps without declaring them, and gets no wpcom_request.
			const codex = await connect( revision, 'codex-mcp-client' );
			const codexTools = await codex.tools();
			expect( codexTools.map( ( tool ) => tool.name ) ).not.toContain( 'wpcom_request' );
			expect(
				codexTools.find( ( tool ) => tool.name === 'present_design_options' )?._meta
			).toEqual( {
				ui: { resourceUri: DESIGN_PICKER_URI },
			} );
			expect( await codex.resources() ).toContain( DESIGN_PICKER_URI );
			await codex.close();

			const apps = await connect( revision, 'some-agent', APPS );
			await apps.tools();
			expect( await apps.resources() ).toContain( DESIGN_PICKER_URI );
			await apps.close();
		} );

		it( "leaves Studio's skills to a client that asks for them", async () => {
			const client = await connect( revision, 'some-agent' );
			const description = async () =>
				( await client.tools() ).find( ( tool ) => tool.name === 'studio_instructions' )!
					.description;
			expect( await description() ).toContain( '- build-site: ' );

			expect( await client.skills() ).toContain( 'build-site' );
			expect( await description() ).not.toContain( '- build-site: ' );
			await client.close();

			const declared = await connect( revision, 'some-agent', {
				extensions: { 'io.modelcontextprotocol/skills': {} },
			} );
			expect(
				( await declared.tools() ).find( ( tool ) => tool.name === 'studio_instructions' )!
					.description
			).not.toContain( '- build-site: ' );
			await declared.close();
		} );
	}
);

it( 'hands the design options to the agent when the picker page is not built', async () => {
	vi.mocked( designPicker.designPickerPage ).mockReturnValue( null );
	const client = await connect( 'new', 'some-agent', APPS );
	const present = ( await client.tools() ).find(
		( tool ) => tool.name === 'present_design_options'
	);

	expect( present?._meta ).toBeUndefined();
	expect( present?.description ).not.toContain( 'clickable picker' );
	expect( await client.resources() ).toEqual( [] );
	await client.close();
} );

it( 'serves what fits a client on 2026-07-28 that does not name itself', async () => {
	const client = await connect( 'new', undefined, APPS );
	expect(
		( await client.tools() ).find( ( tool ) => tool.name === 'present_design_options' )?._meta
	).toEqual( { ui: { resourceUri: DESIGN_PICKER_URI } } );
	expect( await client.resources() ).toContain( DESIGN_PICKER_URI );
	expect( sessionStart ).toHaveBeenCalledTimes( 1 );
	await client.close();
} );

it( 'tells a client on the 2025 revisions that its tools changed once it asks for the skills', async () => {
	const client = await connect( 'old', 'some-agent' );
	await client.skills();
	await client.skills();
	await vi.waitFor( () =>
		expect( client.notices ).toEqual( [ 'notifications/tools/list_changed' ] )
	);
	await client.close();

	// The plugin lists Studio's skills itself, so its server's tools stay as they are.
	vi.stubEnv( 'STUDIO_PLUGIN_ID', 'wp-studio@studio' );
	const plugin = await connect( 'old', 'some-agent' );
	expect( await plugin.skills() ).toEqual( [] );
	await plugin.tools();
	expect( plugin.notices ).toEqual( [] );
	await plugin.close();
} );

it( 'starts without generate_images when the image provider can not be read', async () => {
	// As when an agent app's sandbox keeps the CLI from taking the token renewal's lock.
	vi.spyOn( cliAgentHost, 'imageGenerator' ).mockRejectedValue(
		Object.assign( new Error( 'EPERM: operation not permitted, mkdir' ), { code: 'EPERM' } )
	);
	const client = await connect( 'new', 'some-agent' );
	const tools = ( await client.tools() ).map( ( tool ) => tool.name );
	expect( tools ).toContain( 'studio_instructions' );
	expect( tools ).not.toContain( 'generate_images' );
	await client.close();
} );

describe.each( [ 'old', 'new' ] as const )(
	'a file in a tool call on the %s protocol revisions',
	( revision ) => {
		const FILES = { extensions: { 'io.modelcontextprotocol/files': {} } };
		const backup = Buffer.from( 'a backup of a site' );
		const file = ( changes: object = {} ) => ( {
			id: 'file-1',
			name: 'backup.zip',
			mimeType: 'application/zip',
			size: backup.length,
			data: backup.toString( 'base64' ),
			...changes,
		} );
		// What site_import was given, read while the tool runs.
		let imported: { path: string; bytes: Buffer }[];

		beforeEach( () => {
			imported = [];
			vi.spyOn( cliAgentHost.sites, 'resolve' ).mockResolvedValue( {
				id: 'site-1',
				name: 'Shop',
				path: '/sites/shop',
				url: 'http://localhost:8881',
			} as Awaited< ReturnType< typeof cliAgentHost.sites.resolve > > );
			vi.spyOn( cliAgentHost.sites, 'import' ).mockImplementation( async ( _site, importFile ) => {
				imported.push( { path: importFile, bytes: await fs.readFile( importFile ) } );
			} );
		} );

		it( 'offers the file argument only to a client that sends files', async () => {
			const plain = await connect( revision, 'claude-code' );
			const sender = await connect( revision, 'claude-code', FILES );
			const importFile = async ( client: typeof plain ) =>
				( await client.tools() ).find( ( tool ) => tool.name === 'site_import' )?.inputSchema
					.properties.importFile;

			expect( await importFile( plain ) ).toMatchObject( { type: 'string' } );
			expect( await importFile( sender ) ).toMatchObject( {
				anyOf: [
					{ type: 'string' },
					{
						type: 'object',
						'x-mcp-file': { accept: expect.arrayContaining( [ '.zip', '.sql' ] ) },
						required: [ 'id', 'mimeType', 'size' ],
					},
				],
			} );
			await plain.close();
			await sender.close();
		} );

		it( 'imports the file a call sends, then removes its copy', async () => {
			const client = await connect( revision, 'claude-code', FILES );

			const result = await client.call( 'site_import', { nameOrPath: 'Shop', importFile: file() } );

			expect( result ).toMatchObject( {
				isError: false,
				content: [ { text: 'Imported backup.zip into "Shop".' } ],
			} );
			expect( imported ).toHaveLength( 1 );
			expect( path.basename( imported[ 0 ].path ) ).toBe( 'backup.zip' );
			expect( imported[ 0 ].bytes.equals( backup ) ).toBe( true );
			await expect( fs.access( imported[ 0 ].path ) ).rejects.toThrow();
			await client.close();
		} );

		it( 'takes a small file from a client that did not say it sends files', async () => {
			const client = await connect( revision, 'claude-code' );

			await client.call( 'site_import', { nameOrPath: 'Shop', importFile: file() } );

			expect( imported[ 0 ]?.bytes.equals( backup ) ).toBe( true );
			await client.close();
		} );

		it( 'still imports a file by its path', async () => {
			const client = await connect( revision, 'claude-code', FILES );
			const importFile = path.join( directory, 'backup.sql' );
			await fs.writeFile( importFile, backup );

			await client.call( 'site_import', { nameOrPath: 'Shop', importFile } );

			expect( imported ).toEqual( [ { path: importFile, bytes: backup } ] );
			await client.close();
		} );

		it( 'saves a file under its base name, inside its own folder', async () => {
			const client = await connect( revision, 'claude-code', FILES );

			await client.call( 'site_import', {
				nameOrPath: 'Shop',
				importFile: file( { name: '../../outside/backup.zip' } ),
			} );

			expect( path.basename( imported[ 0 ].path ) ).toBe( 'backup.zip' );
			expect( imported[ 0 ].path.startsWith( os.tmpdir() ) ).toBe( true );
			await client.close();
		} );

		it.each( [
			[ 'has no data', { data: undefined }, /only in the call itself/ ],
			[ 'is not the size it states', { size: backup.length + 1 }, /is not \d+ bytes/ ],
			[ 'is not base64', { data: 'not base64!' }, /is not \d+ bytes/ ],
			[
				'does not match its digest',
				{ digest: { algorithm: 'sha-256', value: 'wrong' } },
				/does not match its digest/,
			],
			[ 'is of a type the tool does not take', { name: 'backup.exe' }, /one of these types/ ],
			[ 'states a size over the limit', { size: 64 * 1024 * 1024 }, /Give the path/ ],
		] )( 'does not run the tool for a file that %s', async ( _case, changes, message ) => {
			const client = await connect( revision, 'claude-code', FILES );

			const result = await client.call( 'site_import', {
				nameOrPath: 'Shop',
				importFile: file( changes ),
			} );

			expect( result ).toMatchObject( { isError: true } );
			expect( result.content[ 0 ].text ).toMatch( message );
			expect( imported ).toEqual( [] );
			await client.close();
		} );
	}
);

describe.each( [ 'old', 'new' ] as const )(
	'the files of a command on the %s protocol revisions',
	( revision ) => {
		const FILES = { extensions: { 'io.modelcontextprotocol/files': {} } };
		const plugin = Buffer.from( 'a plugin' );
		const file = ( name: string, changes: object = {} ) => ( {
			id: name,
			name,
			mimeType: 'application/zip',
			size: plugin.length,
			data: plugin.toString( 'base64' ),
			...changes,
		} );
		// The commands WP-CLI was given, with what the files they name held while it ran.
		let commands: { args: string[]; files: string[] }[];

		beforeEach( () => {
			commands = [];
			vi.spyOn( cliAgentHost.sites, 'resolve' ).mockResolvedValue( {
				id: 'site-1',
				name: 'Shop',
				path: '/sites/shop',
				url: 'http://localhost:8881',
			} as Awaited< ReturnType< typeof cliAgentHost.sites.resolve > > );
			vi.spyOn( cliAgentHost.sites, 'wpCli' ).mockImplementation( async ( _site, args ) => {
				const paths = args.filter( ( arg ) => path.isAbsolute( arg ) );
				const files = await Promise.all( paths.map( ( arg ) => fs.readFile( arg, 'utf8' ) ) );
				commands.push( { args, files } );
				return { exitCode: 0, stdout: `Installed ${ paths.join( ' ' ) }`, stderr: '' };
			} );
		} );

		it( 'offers the files of a command only to a client that sends files', async () => {
			const plain = await connect( revision, 'claude-code' );
			const sender = await connect( revision, 'claude-code', FILES );
			const properties = async ( client: typeof plain ) =>
				( await client.tools() ).find( ( tool ) => tool.name === 'wp_cli' )?.inputSchema.properties;

			expect( await properties( plain ) ).not.toHaveProperty( 'files' );
			expect( await properties( sender ) ).toMatchObject( {
				files: { type: 'array', items: { 'x-mcp-file': {} } },
			} );
			await plain.close();
			await sender.close();
		} );

		it( 'runs the command on the files it names, then removes them', async () => {
			const client = await connect( revision, 'claude-code', FILES );

			const result = await client.call( 'wp_cli', {
				nameOrPath: 'Shop',
				command: 'plugin install my-plugin.zip second.zip --activate',
				files: [ file( 'my-plugin.zip' ), file( 'second.zip' ) ],
			} );

			const [ { args, files } ] = commands;
			expect( args.map( ( arg ) => path.basename( arg ) ) ).toEqual( [
				'plugin',
				'install',
				'my-plugin.zip',
				'second.zip',
				'--activate',
			] );
			expect( files ).toEqual( [ 'a plugin', 'a plugin' ] );
			await expect( fs.access( args[ 2 ] ) ).rejects.toThrow();
			// The answer names the files as the client did, not where they were saved.
			expect( result.content[ 0 ].text ).toBe( 'Installed my-plugin.zip second.zip' );
			await client.close();
		} );

		it( 'names a file that is the value of an option', async () => {
			const client = await connect( revision, 'claude-code', FILES );

			await client.call( 'wp_cli', {
				nameOrPath: 'Shop',
				command: 'media import "team photo.jpg" --featured_image --post_id=4',
				files: [ file( 'team photo.jpg' ) ],
			} );

			expect( path.basename( commands[ 0 ].args[ 2 ] ) ).toBe( 'team photo.jpg' );
			expect( commands[ 0 ].files ).toEqual( [ 'a plugin' ] );
			await client.close();
		} );

		it( 'runs a command with no files as before', async () => {
			const client = await connect( revision, 'claude-code', FILES );

			await client.call( 'wp_cli', { nameOrPath: 'Shop', command: 'plugin list' } );

			expect( commands ).toEqual( [ { args: [ 'plugin', 'list' ], files: [] } ] );
			await client.close();
		} );

		it.each( [
			[ 'the command does not name', 'plugin list', [ file( 'my-plugin.zip' ) ], /does not name/ ],
			[
				'has the name of another file',
				'plugin install a.zip',
				[ file( 'a.zip' ), file( 'a.zip', { id: 'other' } ) ],
				/a name of its own/,
			],
			[
				'has no name',
				'plugin install a.zip',
				[ file( 'a.zip', { name: undefined } ) ],
				/a name of its own/,
			],
			[
				'has no data',
				'plugin install a.zip',
				[ file( 'a.zip', { data: undefined } ) ],
				/only in the call itself/,
			],
		] )(
			'does not run the command for a file that %s',
			async ( _case, command, files, message ) => {
				const client = await connect( revision, 'claude-code', FILES );

				const result = await client.call( 'wp_cli', { nameOrPath: 'Shop', command, files } );

				expect( result ).toMatchObject( { isError: true } );
				expect( result.content[ 0 ].text ).toMatch( message );
				expect( commands ).toEqual( [] );
				await client.close();
			}
		);
	}
);

it( 'says in its capabilities how large a file in a call can be', async () => {
	const client = await connect( 'new', 'claude-code' );

	const { capabilities } = await client.request< {
		capabilities: { extensions?: Record< string, unknown > };
	} >( 'server/discover' );

	expect( capabilities.extensions?.[ 'io.modelcontextprotocol/files' ] ).toEqual( {
		maxInlineBytes: 32 * 1024 * 1024,
	} );
	await client.close();
} );
