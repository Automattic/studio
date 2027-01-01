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
	unlaunchedPreview = false,
	images: BrowserAgentTurnConfig[ 'images' ] = [],
	live = createDiskLiveSite( root ),
	liveGalleryEdit?: BrowserAgentTurnConfig[ 'liveGalleryEdit' ],
	showArtifact = vi.fn(),
	stream?: BrowserAgentTurnConfig[ 'ai' ][ 'stream' ]
) {
	const host = {
		...createFakeHost( root ),
		openLiveSite: async () => live,
		ui: liveGalleryEdit ? { showArtifact, reloadPreview: vi.fn() } : undefined,
	};
	const config: BrowserAgentTurnConfig = {
		sessionId: 'chat',
		liveGalleryEdit,
		prompt,
		images,
		entries,
		append: async ( entry ) => {
			const id = `entry-${ entries.length }`;
			entries.push( { ...entry, id, parentId: null, timestamp: '' } as SessionEntry );
			return id;
		},
		ai: { model: faux.getModel(), stream } as BrowserAgentTurnConfig[ 'ai' ],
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

it( 'sends a site’s own agent only the user’s words', async () => {
	faux.setResponses( [ fauxAssistantMessage( 'Hi.' ) ] );
	const stream = faux.streamSimple;
	await startTurn( 'Hello', [], undefined, false, [], undefined, undefined, undefined, stream )
		.result;
	expect( entries.map( ( entry ) => entry.type ) ).toEqual( [ 'message', 'message' ] );
} );

it.each( [ 'edit', 'variation', 'import failure', 'question', 'cancel', 'invalid' ] )(
	'handles a selected gallery photo on a live site (%s)',
	async ( scenario ) => {
		const live = createDiskLiveSite( root );
		const entryId = 'photos:images:0-2';
		const source = {
			id: 'gallery-image:' + entryId,
			name: 'Rose.jpg',
			mimeType: 'image/jpeg' as const,
			dataBase64: '/9j/2Q==',
			size: 4,
		};
		const crop = { ...source, id: 'drawing', annotationCapture: true, dataBase64: 'YQ==', size: 1 };
		const png =
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
		const onUpdated = vi.fn();
		const onImportFailed = vi.fn();
		const showArtifact = vi.fn();
		const imported: string[] = [];
		let prompt = '';
		vi.spyOn( live, 'wpCli' ).mockImplementation( async ( args ) => {
			let stdout = '';
			if ( args[ 1 ].includes( 'media_handle_sideload' ) ) {
				for ( const name of await live.files.list( live.drafts ) ) {
					if ( ! name.endsWith( '.tmp' ) ) continue;
					const file = live.drafts + '/' + name;
					imported.push( Buffer.from( await live.files.read( file ) ).toString( 'base64' ) );
					await live.files.remove( file );
				}
				stdout =
					scenario === 'import failure' && imported.length === 2
						? '[{"error":"Upload failed."}]'
						: '[{"id":6,"url":"https://example.com/rose.jpg"}]';
			} else if ( args[ 1 ].includes( '_studio_image_edit_' ) ) {
				stdout = JSON.stringify( {
					destinations: [
						{
							id: '3bab4ca3-cb1c-4262-97cd-5258a89674e5',
							kind: 'page',
							title: 'Home',
							url: 'https://example.com/',
						},
					],
					failed: false,
				} );
			} else if ( args[ 1 ].includes( 'wp_getimagesize' ) ) {
				stdout =
					scenario === 'variation'
						? 'variation:image/png'
						: scenario === 'question'
						? 'absent'
						: scenario === 'invalid'
						? 'invalid'
						: 'image/png';
			} else if ( args[ 1 ] === 'edit' ) {
				const [ file ] = await live.files.list( live.drafts );
				await live.files.write(
					live.drafts +
						'/' +
						file.replace( /\.jpeg$/, scenario === 'variation' ? '-variation.png' : '-edited.png' ),
					Buffer.from( png, 'base64' )
				);
				if ( scenario === 'cancel' ) turn.interrupt();
			}
			return { exitCode: 0, stderr: '', stdout };
		} );
		faux.setResponses( [
			( context ) => {
				prompt = JSON.stringify( context.messages.at( -1 ) );
				return scenario === 'question'
					? fauxAssistantMessage( 'Rose.' )
					: fauxAssistantMessage(
							fauxToolCall( 'wp_cli', { nameOrPath: 'Bakery', command: 'eval edit' } ),
							{ stopReason: 'toolUse' }
					  );
			},
			fauxAssistantMessage( 'Done.' ),
		] );
		const turn = startTurn(
			scenario,
			[],
			undefined,
			false,
			[ crop, source ],
			live,
			{ entryId, turnId: 'turn', onImportFailed, onUpdated },
			showArtifact
		);
		if ( scenario === 'invalid' )
			await expect( turn.result ).rejects.toThrow( /original is unchanged/ );
		else await turn.result;
		expect( prompt ).toContain( 'full gallery image is attachment 2' );
		expect( prompt ).toContain( 'Image 2: attachment ID 6' );
		expect( await live.files.list( live.drafts ) ).toEqual( [] );
		expect( onImportFailed ).toHaveBeenCalledTimes( scenario === 'import failure' ? 1 : 0 );
		if ( scenario === 'edit' ) {
			expect( onUpdated ).toHaveBeenCalledWith(
				expect.objectContaining( {
					count: 1,
					destinations: [
						{
							id: '3bab4ca3-cb1c-4262-97cd-5258a89674e5',
							attachmentId: 6,
							kind: 'page',
							title: 'Home',
							url: 'https://example.com/',
						},
					],
				} )
			);
		} else if ( scenario === 'variation' ) {
			expect( onUpdated ).toHaveBeenCalledWith( { count: 0 } );
		} else {
			expect( onUpdated ).not.toHaveBeenCalled();
		}
		if ( scenario === 'edit' || scenario === 'variation' || scenario === 'import failure' ) {
			expect( imported ).toEqual( [ source.dataBase64, png ] );
			expect( showArtifact.mock.calls[ 0 ][ 0 ].widgets[ 0 ].widgetProps ).toMatchObject( {
				galleryParent: entryId,
				galleryTurn: 'turn',
				alt: 'Rose-edited.png',
				url: 'data:image/png;base64,' + png,
			} );
		} else {
			expect( imported ).toEqual( [ source.dataBase64 ] );
			expect( showArtifact ).not.toHaveBeenCalled();
		}
	}
);

it.each( [ true, false ] )(
	'imports sent images on the chat server before the model sees them (preview: %s)',
	async ( preview ) => {
		const live = createDiskLiveSite( root );
		const write = vi.spyOn( live.files, 'write' );
		const wpCli = vi.spyOn( live, 'wpCli' ).mockResolvedValue( {
			exitCode: 0,
			stderr: '',
			stdout: JSON.stringify( [
				{ id: 17, url: 'https://example.com/snow.jpg' },
				{ id: 18, url: 'https://example.com/arch.jpg' },
			] ),
		} );
		const snow = {
			id: 'snow',
			name: 'snow.jpg',
			mimeType: 'image/jpeg' as const,
			dataBase64: 'YQ==',
			size: 1,
		};
		const arch = { ...snow, id: 'arch', name: 'arch.jpg', dataBase64: 'Yg==' };
		const messages: string[] = [];
		faux.setResponses( [
			( context ) => {
				messages.push( JSON.stringify( context.messages.at( -1 ) ) );
				turn.steer( 'Use this too', [ snow ] );
				return fauxAssistantMessage( 'OK.' );
			},
			( context ) => {
				messages.push( JSON.stringify( context.messages.at( -1 ) ) );
				return fauxAssistantMessage( 'Done.' );
			},
			fauxAssistantMessage( 'Ready.' ),
		] );
		const turn = startTurn(
			'Add these',
			[],
			undefined,
			preview,
			[ snow, { ...snow, id: 'crop', annotationCapture: true }, arch ],
			live
		);
		await turn.result;
		expect( write ).toHaveBeenCalledTimes( 3 );
		expect( write ).toHaveBeenNthCalledWith(
			1,
			expect.stringContaining( live.drafts ),
			new Uint8Array( [ 97 ] )
		);
		expect( write ).toHaveBeenNthCalledWith(
			2,
			expect.stringContaining( live.drafts ),
			new Uint8Array( [ 98 ] )
		);
		expect( messages[ 0 ] ).toContain(
			'Image 1: attachment ID 17, URL https://example.com/snow.jpg'
		);
		expect( messages[ 0 ] ).toContain(
			'Image 3: attachment ID 18, URL https://example.com/arch.jpg'
		);
		expect( messages[ 1 ] ).toContain( 'Image 1: attachment ID 17' );
		await startTurn( 'Next', [], undefined, preview, [], live ).result;
		expect( wpCli ).toHaveBeenCalledTimes( 2 );
	}
);

it( 'cleans up live drafts after a failed import and keeps the chat working', async () => {
	const live = createDiskLiveSite( root );
	vi.spyOn( live, 'wpCli' ).mockRejectedValue( new Error( 'WordPress failed to start' ) );
	faux.setResponses( [ fauxAssistantMessage( 'Done.' ) ] );
	const turn = startTurn(
		'Add photo',
		[],
		undefined,
		false,
		[ { id: 'photo', name: 'photo.png', dataBase64: 'YQ==', size: 1, mimeType: 'image/png' } ],
		live
	);
	expect( await turn.result ).toEqual( {} );
	expect( await live.files.list( live.drafts ) ).toEqual( [] );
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
		  "site_copy",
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

it( 'asks the model to continue after a reply hits the output token limit', async () => {
	let continues = 0;
	faux.setResponses( [
		fauxAssistantMessage(
			fauxToolCall( 'Write', { path: 'wp-content/note.txt', content: 'hello' } ),
			{ stopReason: 'length' }
		),
		fauxAssistantMessage( [], { stopReason: 'length' } ),
		() => {
			continues += 1;
			return fauxAssistantMessage( 'Wrote a shorter note.' );
		},
	] );

	expect( await startTurn( 'Write a note' ).result ).toEqual( {} );
	expect( continues ).toBe( 1 );
	expect(
		entries.some(
			( entry ) =>
				entry.type === 'message' &&
				entry.message.role === 'assistant' &&
				entry.message.content.some(
					( block ) => block.type === 'text' && block.text === 'Wrote a shorter note.'
				)
		)
	).toBe( true );
} );

it( 'keeps going when the model recovers from each of several cut-off replies', async () => {
	const write = ( stopReason: 'length' | 'toolUse' ) =>
		fauxAssistantMessage( fauxToolCall( 'Write', { path: 'wp-content/note.txt', content: 'hi' } ), {
			stopReason,
		} );
	faux.setResponses( [
		write( 'length' ),
		write( 'toolUse' ),
		write( 'length' ),
		write( 'toolUse' ),
		write( 'length' ),
		write( 'toolUse' ),
		fauxAssistantMessage( 'All done.' ),
	] );

	expect( await startTurn( 'Write a note' ).result ).toEqual( {} );
} );

it( 'ends with an error when length stops keep cutting the reply off', async () => {
	faux.setResponses( [
		fauxAssistantMessage( [], { stopReason: 'length' } ),
		fauxAssistantMessage( [], { stopReason: 'length' } ),
		fauxAssistantMessage( [], { stopReason: 'length' } ),
	] );

	const result = await startTurn( 'Write a note' ).result;
	expect( result.failure ).toBe(
		'The reply was cut off because it reached the output limit. Try again with a smaller request.'
	);
} );
