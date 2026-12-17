import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBrowserAgent, type BrowserAgentTurnConfig } from '@studio/agent/browser';
import { resolveConversationTools } from '@studio/agent/node/tools';
import { createFakeHost } from '../../node/tests/fake-host';
import { createDiskLiveSite, DISK_LIVE_SITE_PATH } from './disk-live-site';
import type { TranscriptContext } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

const faux = createFauxCore( { models: [ { id: 'faux', input: [ 'text', 'image' ] } ] } );

vi.mock( '@studio/agent/browser/models', () => ( {
	createStreamFn: () => faux.streamSimple,
} ) );

let root: string;
let entries: SessionEntry[];

beforeEach( async () => {
	root = await mkdtemp( path.join( os.tmpdir(), 'studio-browser-turn-' ) );
	entries = [];
} );

afterEach( async () => {
	await rm( root, { recursive: true, force: true } );
} );

function turn( prompt: string, events: string[] = [] ) {
	const host = { ...createFakeHost( root ), openLiveSite: async () => createDiskLiveSite( root ) };
	const config: BrowserAgentTurnConfig = {
		sessionId: 'chat',
		prompt,
		entries,
		append: async ( entry ) => {
			const id = `entry-${ entries.length }`;
			entries.push( { ...entry, id, parentId: null, timestamp: '' } as SessionEntry );
			return id;
		},
		ai: { model: faux.getModel() } as BrowserAgentTurnConfig[ 'ai' ],
		activeSite: { name: 'Bakery', path: '', running: true, remoteSite: 'wpcom:1' },
		onEvent: ( event ) => {
			if ( event.type === 'message_end' ) {
				events.push( event.message.role );
			}
		},
	};
	return createBrowserAgent( { host } ).runTurn( config ).result;
}

it( 'runs a turn on the site’s server and records it in the entries the Node runtime writes', async () => {
	const requests: TranscriptContext[] = [];
	faux.setResponses( [
		( context ) => {
			requests.push( context );
			return fauxAssistantMessage(
				fauxToolCall( 'Write', { path: 'wp-content/note.txt', content: 'hello' } ),
				{ stopReason: 'toolUse' }
			);
		},
		fauxAssistantMessage( 'Done.' ),
		( context ) => {
			requests.push( context );
			return fauxAssistantMessage( 'Still here.' );
		},
	] );
	const events: string[] = [];

	expect( await turn( 'Write a note', events ) ).toEqual( {} );

	expect( await readFile( path.join( root, 'wp-content/note.txt' ), 'utf8' ) ).toBe( 'hello' );
	expect(
		entries.map( ( entry ) =>
			entry.type === 'message'
				? entry.message.role
				: `${ entry.type }:${ ( entry as { customType?: string } ).customType }`
		)
	).toEqual( [
		'custom_message:studio.turn_context',
		'user',
		'assistant',
		'toolResult',
		'assistant',
	] );
	expect( events ).toEqual( [ 'custom', 'user', 'assistant', 'toolResult', 'assistant' ] );
	const [ system, context ] = requests[ 0 ].messages;
	expect( system.role ).toBe( 'system' );
	expect( JSON.stringify( context ) ).toContain( `<studio-context>` );
	expect( JSON.stringify( context ) ).toContain( DISK_LIVE_SITE_PATH );

	// The next turn reads the conversation from its entries, and states the same site only once.
	await turn( 'And now?' );
	expect( entries.slice( 5 ).map( ( entry ) => entry.type ) ).toEqual( [ 'message', 'message' ] );
	expect( requests[ 1 ].messages.map( ( message ) => message.role ) ).toEqual( [
		'system',
		'user',
		'user',
		'assistant',
		'toolResult',
		'assistant',
		'user',
	] );
} );

it( 'offers the Node runtime’s tools for a live site, minus the ones for sites on a computer', async () => {
	const requests: TranscriptContext[] = [];
	faux.setResponses( [
		( context ) => {
			requests.push( context );
			return fauxAssistantMessage( 'Hi.' );
		},
	] );
	await turn( 'Hi' );

	const offered = (
		requests[ 0 ].messages[ 0 ] as { toolsAdded: { name: string }[] }
	 ).toolsAdded.map( ( tool ) => tool.name );
	const host = createFakeHost( root );
	const node = resolveConversationTools( host, {
		tracks: { session_id: 'chat' } as never,
		liveSite: createDiskLiveSite( root ),
	} ).map( ( tool ) => tool.name );
	const fileTools = [ 'Read', 'Write', 'Edit', 'Grep', 'Glob', 'Ls' ];
	const local = node.filter( ( name ) => ! offered.includes( name ) );
	expect( offered ).toEqual( [
		...node.filter( ( name ) => ! local.includes( name ) ),
		...fileTools,
	] );
	expect( local ).toMatchInlineSnapshot( `
		[
		  "site_create",
		  "site_list",
		  "site_info",
		  "site_set",
		  "site_start",
		  "site_stop",
		  "site_delete",
		  "preview_create",
		  "preview_list",
		  "preview_update",
		  "preview_delete",
		  "install_taxonomy_scripts",
		  "site_connected_remote_sites",
		  "wpcom_request",
		  "site_push",
		  "site_pull",
		  "site_import",
		  "site_export",
		  "open_annotation_browser",
		  "save_skill",
		]
	` );
} );

it( 'works on a site through its own MCP server alone, with no WP-CLI and no file tools', async () => {
	const requests: TranscriptContext[] = [];
	const calls: [ string, Record< string, unknown > ][] = [];
	const openLiveSite = vi.fn();
	const mcp = {
		url: 'https://bakery.example',
		listTools: async () => [
			{
				name: 'mcp-adapter-execute-ability',
				description: 'Runs an ability.',
				inputSchema: {
					type: 'object',
					properties: { ability_name: { type: 'string' }, parameters: { type: 'object' } },
					required: [ 'ability_name' ],
				},
			},
		],
		callTool: async ( name: string, args: Record< string, unknown > ) => {
			calls.push( [ name, args ] );
			return { content: [ { type: 'text', text: '{"success":true,"data":{"status":201}}' } ] };
		},
		close: async () => {},
	};
	faux.setResponses( [
		( context ) => {
			requests.push( context );
			return fauxAssistantMessage(
				fauxToolCall( 'site_mcp_adapter_execute_ability', {
					ability_name: 'studio/rest-request',
					parameters: { method: 'POST', path: '/wp/v2/pages', body: { title: 'Menu' } },
				} ),
				{ stopReason: 'toolUse' }
			);
		},
		fauxAssistantMessage( 'Added the page.' ),
	] );
	const host = { ...createFakeHost( root ), openLiveSite, openMcpSite: async () => mcp };

	const result = await createBrowserAgent( { host } ).runTurn( {
		sessionId: 'mcp-chat',
		prompt: 'Add a menu page',
		entries: [],
		append: async () => 'entry',
		ai: { model: faux.getModel() } as BrowserAgentTurnConfig[ 'ai' ],
		activeSite: { name: 'Bakery', path: '', running: true, remoteSite: 'wpcom:1' },
		onEvent: () => {},
	} ).result;

	expect( result ).toEqual( {} );
	expect( openLiveSite ).not.toHaveBeenCalled();
	expect( calls ).toEqual( [
		[
			'mcp-adapter-execute-ability',
			{
				ability_name: 'studio/rest-request',
				parameters: { method: 'POST', path: '/wp/v2/pages', body: { title: 'Menu' } },
			},
		],
	] );
	const offered = (
		requests[ 0 ].messages[ 0 ] as { toolsAdded: { name: string }[] }
	 ).toolsAdded.map( ( tool ) => tool.name );
	expect( offered ).toContain( 'site_mcp_adapter_execute_ability' );
	for ( const name of [ 'wp_cli', 'Read', 'Write', 'Edit', 'scaffold_theme', 'take_screenshot' ] ) {
		expect( offered ).not.toContain( name );
	}
	const context = JSON.stringify( requests[ 0 ].messages[ 1 ] );
	expect( context ).toContain( 'only through its own MCP server' );
	expect( context ).toContain( 'edit-manage-mcp-site' );
} );
