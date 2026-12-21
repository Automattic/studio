import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoadedAiSession } from '@studio/agent/protocol/sessions/types';
import { LiveChats } from '../chats';
import { LiveAgentRuns } from './runs';

vi.mock( '../user-settings', () => ( {
	readAgentSettings: async () => ( { skills: [] } ),
} ) );

vi.mock( '../sites', () => ( {
	isUnlaunchedPreview: async () => false,
} ) );

vi.mock( '../ssh', () => ( {
	openSite: async () => ( { path: '/site', files: {}, close: async () => {} } ),
} ) );

afterEach( () => vi.unstubAllGlobals() );

it( 'uses the saved agent selection on the next browser turn', async () => {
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
			kind: 'status-update',
			taskId: 'task-1',
			final: true,
			status: { state: 'completed', message: { parts: [ { kind: 'text', text: 'Reply' } ] } },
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
	await expect( runs.setSessionSiteAgent( chat.id, { agentId: 'reviewer' } ) ).rejects.toThrow(
		'has no site agent'
	);
	await chats.appendCustom( chat.id, 'studio.site_agent', {
		siteId: site.id,
		agentId: 'site-agent',
	} );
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
