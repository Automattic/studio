import { describe, expect, it, vi } from 'vitest';
import { STUDIO_AGENT, remoteChatMembers } from '@studio/agent/protocol/sessions/chat-members';
import { LiveChats } from '../chats';
import type { LoadedAiSession } from '@studio/agent/protocol/sessions/types';
import { LiveAgentRuns } from './runs';

const { runTurn } = vi.hoisted( () => ( { runTurn: vi.fn() } ) );
vi.mock( '@studio/agent/browser', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/agent/browser') >() ),
	createBrowserAgent: () => ( { runTurn } ),
} ) );
vi.mock( '../sites', () => ( { isUnlaunchedPreview: async () => false } ) );
vi.mock( '../user-settings', () => ( { readAgentSettings: async () => ( { skills: [] } ) } ) );
vi.mock( '@studio/common/lib/studio-assistant-quota', () => ( {
	fetchStudioAssistantQuota: async () => undefined,
	canUsePaidAiModels: () => false,
} ) );
vi.mock( '@studio/providers/wpcom/browser', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/providers/wpcom/browser') >() ),
	wpcomAi: { model: async () => ( {} ) },
	createSiteAgentConnection: () => ( {} ),
} ) );

it.each( [ 'success', 'interrupted', 'error' ] )(
	'dispatches a single prompt in roster order (%s)',
	async ( outcome ) => {
		const chats = new LiveChats( () => {} );
		const site = { id: 'wpcom:123', name: 'Example', url: 'https://example.test' };
		const members = remoteChatMembers( site.id, undefined, [
			'studio',
			{ agentId: 'site-agent', name: 'Editor' },
		] );
		const history: LoadedAiSession[ 'entries' ] = [
			{
				type: 'custom',
				id: 'members',
				parentId: null,
				timestamp: '',
				customType: 'studio.chat_members',
				data: { members },
			},
		];
		vi.spyOn( chats, 'read' ).mockImplementation(
			async () => ( { site, entries: [ ...history ] } ) as never
		);
		vi.spyOn( chats, 'takeLease' ).mockResolvedValue( undefined );
		const release = vi.spyOn( chats, 'releaseLease' ).mockResolvedValue( undefined );
		const append = vi.spyOn( chats, 'append' ).mockImplementation( async ( _id, entry ) => {
			const id = String( history.length );
			history.push( { ...entry, id, parentId: null, timestamp: '' } );
			return id;
		} );
		let finish!: ( result: { failure?: string } ) => void;
		const result = new Promise< { failure?: string } >( ( resolve ) => {
			finish = resolve;
		} );
		runTurn
			.mockReset()
			.mockReturnValueOnce( { result, interrupt: () => finish( {} ) } )
			.mockReturnValue( { result: Promise.resolve( {} ) } );
		const emit = vi.fn();
		const runs = new LiveAgentRuns( chats, { name: 'wp-cli', url: '/wp-cli' }, emit );
		runs.setSignIn( {
			token: 'test',
			user: { id: 7, email: 'user@example.test', displayName: 'Test' },
			expiresAt: Date.now() + 60_000,
		} );
		const { runId } = await runs.continueSession( 'chat', 'Build', { turnId: 'input' } );
		await vi.waitFor( () => expect( runTurn ).toHaveBeenCalledTimes( 1 ) );
		expect( runTurn.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			prompt: 'Build',
			additionalReply: false,
			attribution: { author: { id: STUDIO_AGENT.id }, inReplyTo: 'input' },
		} );
		if ( outcome === 'interrupted' ) await runs.interrupt( runId );
		else finish( outcome === 'error' ? { failure: 'first responder failed' } : {} );
		await vi.waitFor( () =>
			expect(
				emit.mock.calls.some( ( [ update ] ) => update.event.type === 'turn.completed' )
			).toBe( true )
		);
		expect( runTurn ).toHaveBeenCalledTimes( outcome === 'success' ? 2 : 1 );
		if ( outcome === 'success' ) {
			expect( runTurn.mock.calls[ 1 ][ 0 ] ).toMatchObject( {
				prompt: 'Build',
				additionalReply: true,
				attribution: { author: { id: members[ 2 ].id, name: 'Editor' }, inReplyTo: 'input' },
			} );
		}
		expect(
			append.mock.calls.filter(
				( [ , entry ] ) => entry.type === 'custom' && entry.customType === 'studio.user_prompt'
			)
		).toEqual( [
			[
				'chat',
				expect.objectContaining( {
					data: expect.objectContaining( {
						author: { id: 'person:wpcom:7', kind: 'person', name: 'Test' },
						inputId: 'input',
					} ),
				} ),
			],
		] );
		expect( history.at( -1 ) ).toMatchObject( {
			customType: 'studio.turn_closed',
			data: { status: outcome },
		} );
		expect( release ).toHaveBeenCalledExactlyOnceWith( 'chat' );
	}
);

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
