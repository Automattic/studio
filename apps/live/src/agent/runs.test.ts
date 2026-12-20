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

it( 'sends only the new prompt to the switched agent in the continued context', async () => {
	const site = { id: 'wpcom:123', name: 'Bakery', url: 'https://example.test' };
	const contextId = 'u7-0123456789abcdef0123456789abcdef';
	const entries: LoadedAiSession[ 'entries' ] = [];
	const chats = new LiveChats( () => {} );
	vi.spyOn( chats, 'create' ).mockImplementation( async ( site, metadata = {} ) => {
		const chat = {
			id: 'local-chat',
			createdAt: '',
			metadata,
			site,
			entryCount: 0,
			lastEntryId: null,
			synced: 0,
			entries,
		};
		vi.spyOn( chats, 'read' ).mockResolvedValue( chat );
		const summary = {
			...metadata,
			id: chat.id,
			createdAt: '',
			updatedAt: '',
			filePath: '',
			eventCount: 0,
		};
		vi.spyOn( chats, 'load' ).mockResolvedValue( { summary, entries } );
		return summary;
	} );
	vi.spyOn( chats, 'appendCustom' ).mockImplementation( async ( _id, customType, data ) => {
		entries.push( {
			type: 'custom',
			id: String( entries.length ),
			parentId: null,
			timestamp: '',
			customType,
			data,
		} );
		return String( entries.length );
	} );
	vi.spyOn( chats, 'append' ).mockResolvedValue( 'entry' );
	vi.spyOn( chats, 'takeLease' ).mockResolvedValue( undefined );
	vi.spyOn( chats, 'releaseLease' ).mockResolvedValue( undefined );
	const requests: Array< { contextId: string; parts: Array< { kind: string; text: string } > } > =
		[];
	vi.stubGlobal( 'fetch', async ( url: string, init?: RequestInit ) => {
		if ( ! String( url ).endsWith( '/ai/agent/reviewer' ) )
			return new Response( null, { status: 404 } );
		const rpc = JSON.parse( String( init?.body ) );
		requests.push( rpc.params.message );
		const final = {
			jsonrpc: '2.0',
			id: rpc.id,
			result: {
				kind: 'status-update',
				taskId: 'task-1',
				contextId,
				final: true,
				status: { state: 'completed', message: { parts: [ { kind: 'text', text: 'Reply' } ] } },
			},
		};
		return new Response( `data: ${ JSON.stringify( final ) }\n\n` );
	} );
	const emit = vi.fn();
	const runs = new LiveAgentRuns( chats, { name: 'wp-cli', url: '/wp-cli' }, emit );
	runs.setSignIn( {
		token: 'test',
		user: { id: 7, email: 'user@example.test', displayName: 'Test' },
		expiresAt: Date.now() + 60000,
	} );
	const chat = await runs.createSession( {
		...site,
		siteAgent: { agentId: 'site-agent' },
		continuation: {
			contextId,
			title: 'Previous chat',
			messages: [ { role: 'user', content: 'Old prompt' } ],
		},
	} );
	expect( entries ).toContainEqual(
		expect.objectContaining( {
			customType: 'studio.site_conversation_message',
			data: { role: 'user', content: 'Old prompt' },
		} )
	);
	await runs.setSessionSiteAgent( chat.id, { agentId: 'reviewer' } );
	await runs.continueSession( chat.id, 'New prompt' );
	await vi.waitFor( () =>
		expect( emit ).toHaveBeenCalledWith(
			expect.objectContaining( {
				event: expect.objectContaining( { type: 'turn.completed', status: 'success' } ),
			} )
		)
	);
	expect( chats.append ).toHaveBeenCalledWith(
		chat.id,
		expect.objectContaining( {
			type: 'message',
			message: expect.objectContaining( { role: 'assistant', agent: 'reviewer' } ),
		} )
	);
	expect( requests ).toHaveLength( 1 );
	expect( requests[ 0 ].contextId ).toBe( contextId );
	const sent = requests[ 0 ].parts.map( ( part ) => part.text ).join( '\n' );
	expect( sent ).toContain( 'New prompt' );
	expect( sent ).not.toContain( 'Old prompt' );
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
