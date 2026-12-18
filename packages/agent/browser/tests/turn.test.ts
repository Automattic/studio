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

function startTurn(
	prompt: string,
	events: string[] = [],
	onAskUser?: BrowserAgentTurnConfig[ 'onAskUser' ],
	unlaunchedPreview = false
) {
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
		activeSite: {
			name: 'Bakery',
			path: '',
			running: true,
			remoteSite: 'wpcom:1',
			unlaunchedPreview,
		},
		onAskUser,
		onEvent: ( event ) => {
			if ( event.type === 'message_end' ) {
				events.push( event.message.role );
			}
		},
	};
	return createBrowserAgent( { host } ).runTurn( config );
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

	expect( await startTurn( 'Write a note', events ).result ).toEqual( {} );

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
	await startTurn( 'And now?' ).result;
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

it( 'switches from local approvals to live approvals in the same chat after launch', async () => {
	const requests: TranscriptContext[] = [];
	function capture( context: TranscriptContext ) {
		requests.push( context );
		return fauxAssistantMessage( 'Done.' );
	}
	faux.setResponses( [ capture, capture ] );
	const ask = vi.fn();
	await startTurn( 'Activate Lather', [], ask, true ).result;
	await startTurn( 'Redesign the homepage', [], ask ).result;

	const [ preview, launched ] = requests.map( ( { messages } ) => {
		const system = messages[ 0 ];
		return system.role === 'system'
			? system.toolsAdded?.find( ( tool ) => tool.name === 'confirm_action' )?.description
			: undefined;
	} );
	expect( preview ).toContain( 'unlaunched preview like a local site' );
	expect( preview ).toContain( 'activating a requested theme' );
	expect( preview ).toContain( 'before launching' );
	expect( preview ).toContain( 'delete or overwrite' );
	expect( preview ).not.toContain( 'a big change' );
	expect( launched ).toContain( 'a big change' );
	expect( launched ).not.toContain( 'unlaunched preview' );
	expect( JSON.stringify( requests[ 0 ].messages.at( -2 ) ) ).toContain(
		'an unlaunched preview on WordPress.com'
	);
	expect( JSON.stringify( requests[ 1 ].messages.at( -2 ) ) ).toContain( 'live on WordPress.com' );
} );

it( 'offers the Node runtime’s tools for a live site, minus the ones for sites on a computer', async () => {
	const requests: TranscriptContext[] = [];
	faux.setResponses( [
		( context ) => {
			requests.push( context );
			return fauxAssistantMessage( 'Hi.' );
		},
	] );
	await startTurn( 'Hi' ).result;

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
		  "inspect_wp_admin",
		  "install_curated_admin",
		  "verify_curated_admin",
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

it( 'asks again for a declined action after the user steers the turn', async () => {
	const ask = vi
		.fn()
		.mockResolvedValueOnce( { 'Replace homepage': 'Decline' } )
		.mockResolvedValueOnce( { 'Replace homepage': 'Approve' } );
	const proposal = () =>
		fauxAssistantMessage(
			fauxToolCall( 'confirm_action', {
				action: 'Replace homepage',
				details: [ 'Replace the headline' ],
			} ),
			{ stopReason: 'toolUse' }
		);
	faux.setResponses( [
		proposal(),
		() => {
			expect( turn.steer( 'Reconsider the headline' ) ).toBe( true );
			return fauxAssistantMessage( 'I left the homepage alone.' );
		},
		proposal(),
		fauxAssistantMessage( 'Done.' ),
	] );
	const turn = startTurn( 'Update my site', [], ask );
	expect( await turn.result ).toEqual( {} );
	expect( ask ).toHaveBeenCalledTimes( 2 );
} );
