import * as browserAgent from '@studio/agent/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoadedAiSession } from '@studio/agent/protocol/sessions/types';
import { LiveChats } from '../chats';
import { LiveAgentRuns } from './runs';

vi.mock( '../user-settings', () => ( {
	readAnalyticsOptOut: async () => true,
	readAgentSettings: async () => ( { skills: [] } ),
} ) );

vi.mock( '../sites', () => ( {
	isUnlaunchedPreview: async () => false,
} ) );

vi.mock( '../ssh', () => ( {
	openSite: async () => ( { path: '/site', files: {}, close: async () => {} } ),
} ) );

afterEach( () => vi.unstubAllGlobals() );

function setupTurn() {
	const site = { id: 'wpcom:123', name: 'Bakery', url: 'https://example.test' };
	const chat = {
		id: 'site-chat',
		site,
		metadata: {},
		createdAt: '',
		entryCount: 0,
		lastEntryId: null,
		synced: 0,
		entries: [] as LoadedAiSession[ 'entries' ],
	};
	const chats = new LiveChats( () => {} );
	vi.spyOn( chats, 'read' ).mockResolvedValue( chat );
	vi.spyOn( chats, 'takeLease' ).mockResolvedValue( undefined );
	vi.spyOn( chats, 'releaseLease' ).mockResolvedValue( undefined );
	vi.spyOn( chats, 'append' ).mockResolvedValue( 'message' );
	vi.spyOn( chats, 'appendCustom' ).mockImplementation( async ( _id, customType, data ) => {
		const id = String( chat.entries.length );
		chat.entries.push( { type: 'custom', id, parentId: null, timestamp: '', customType, data } );
		return id;
	} );
	const fetch = vi.fn( async ( url: string, _init?: RequestInit ) => {
		if ( ! url.endsWith( '/ai/agent/reviewer' ) ) return new Response( null, { status: 404 } );
		const result = {
			statusUpdate: {
				taskId: 'task-1',
				status: { state: 'TASK_STATE_COMPLETED', message: { parts: [ { text: 'Reply' } ] } },
			},
		};
		return new Response( `data: ${ JSON.stringify( { result } ) }\n\n` );
	} );
	vi.stubGlobal( 'fetch', fetch );
	const emit = vi.fn();
	const runs = new LiveAgentRuns( chats, { name: 'wp-cli', url: '/wp-cli' }, emit );
	runs.setSignIn( {
		token: 'test',
		user: { id: 7, email: 'user@example.test', displayName: 'Test' },
		expiresAt: Date.now() + 60000,
	} );
	return { runs, chat, chats, emit, fetch };
}

it( 'uses the saved agent selection on the next browser turn', async () => {
	const { runs, chat, chats, emit, fetch } = setupTurn();
	// The chat started with Studio; hand it to one of the site's agents.
	await runs.setSessionSiteAgent( chat.id, { agentId: 'reviewer' } );
	await runs.continueSession( chat.id, 'Review the draft' );
	await vi.waitFor( () =>
		expect( emit ).toHaveBeenCalledWith(
			expect.objectContaining( {
				event: expect.objectContaining( { type: 'turn.completed', status: 'success' } ),
			} )
		)
	);
	const request = fetch.mock.calls.find( ( [ url ] ) => url.endsWith( '/ai/agent/reviewer' ) );
	expect( JSON.parse( String( request?.[ 1 ]?.body ) ).params.message.contextId ).toBe( chat.id );
	expect( chats.append ).toHaveBeenCalledWith(
		chat.id,
		expect.objectContaining( {
			type: 'message',
			message: expect.objectContaining( { role: 'assistant', agent: 'reviewer' } ),
		} )
	);
} );

it( 'sends the tabs streaming text and complete messages without partial reasoning or tool arguments', async () => {
	const { runs, chat, emit } = setupTurn();
	const text = { role: 'assistant', content: [ { type: 'text', text: 'Checking' } ] };
	const end = {
		type: 'message_end',
		message: {
			...text,
			content: [
				...text.content,
				{ type: 'toolCall', name: 'read', id: 'call', arguments: { path: 'index.php' } },
			],
		},
	};
	const update = ( type: string ) => ( {
		type: 'message_update',
		message: text,
		assistantMessageEvent: { type, partial: text, contentIndex: 0, delta: 'part' },
	} );
	const events = [
		update( 'thinking_delta' ),
		update( 'text_delta' ),
		update( 'toolcall_start' ),
		update( 'toolcall_delta' ),
		update( 'toolcall_end' ),
		end,
	];
	const agent = vi.spyOn( browserAgent, 'createBrowserAgent' ).mockReturnValueOnce( {
		runTurn( { onEvent } ) {
			for ( const event of events ) onEvent( event as Parameters< typeof onEvent >[ 0 ] );
			return { result: Promise.resolve( {} ), interrupt: vi.fn(), steer: () => false };
		},
	} );
	try {
		await runs.continueSession( chat.id, 'Review the draft' );
		await vi.waitFor( () =>
			expect( emit ).toHaveBeenCalledWith(
				expect.objectContaining( { event: expect.objectContaining( { type: 'run.exited' } ) } )
			)
		);
		expect(
			emit.mock.calls.flatMap( ( [ { event } ] ) =>
				event.type === 'message' ? [ event.message ] : []
			)
		).toEqual( [
			update( 'text_delta' ),
			update( 'toolcall_start' ),
			update( 'toolcall_end' ),
			end,
		] );
	} finally {
		agent.mockRestore();
	}
} );

describe( 'Starting a browser turn', () => {
	it( 'rejects the send when the chat lease fails and lets the caller try again', async () => {
		const chats = new LiveChats( () => {} );
		const lease = vi
			.spyOn( chats, 'takeLease' )
			.mockRejectedValueOnce( new Error( 'Lease unavailable' ) )
			.mockResolvedValue( undefined );
		const release = vi.spyOn( chats, 'releaseLease' ).mockResolvedValue( undefined );
		vi.spyOn( chats, 'read' ).mockResolvedValue( undefined );
		const append = vi.spyOn( chats, 'appendCustom' );
		const emit = vi.fn();
		const runs = new LiveAgentRuns( chats, { name: 'wp-cli', url: '/wp-cli' }, emit );
		runs.setSignIn( {
			token: 'test',
			user: { id: 7, email: 'user@example.test', displayName: 'Test' },
			expiresAt: Date.now() + 60000,
		} );
		await expect( runs.continueSession( 'one', 'Build' ) ).rejects.toThrow( 'Lease unavailable' );
		expect( await runs.getActiveRuns() ).toEqual( [] );
		expect( release ).not.toHaveBeenCalled();
		await expect( runs.continueSession( 'one', 'Build' ) ).rejects.toThrow(
			'Session one not found'
		);
		expect( lease ).toHaveBeenCalledTimes( 2 );
		expect( release ).toHaveBeenCalledWith( 'one' );
		expect( append ).not.toHaveBeenCalled();
		expect( emit ).not.toHaveBeenCalled();
	} );
} );
