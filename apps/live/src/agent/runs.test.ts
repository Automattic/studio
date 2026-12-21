import { registerChatAgentRuntime } from '@studio/agent/core/chat-agents';
import { describe, expect, it, vi } from 'vitest';
import { STUDIO_AGENT, type ChatAgent } from '@studio/agent/protocol/chat-agents';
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
} ) );

const editor = {
	...STUDIO_AGENT,
	id: 'agent:editor',
	name: 'Editor',
	runtime: 'test',
	policy: { respond: 'mention' },
} as const satisfies ChatAgent;
const mention = ( id: string ) => ( { type: 'agent' as const, id } );

it( 'routes plain and addressed messages to Studio and a test runtime in order', async () => {
	const seen: string[][] = [];
	const unregister = registerChatAgentRuntime( 'test', {
		listAgents: () => [ editor ],
		async runTurn( member, context ) {
			seen.push(
				context.entries.flatMap( ( entry ) =>
					entry.type === 'message' && 'author' in entry.message
						? [ ( entry.message as { author: { id: string } } ).author.id ]
						: []
				)
			);
			const message = {
				role: 'assistant',
				content: [ { type: 'text', text: 'Edited.' } ],
				author: { id: member.id, kind: 'agent', name: member.name },
				inReplyTo: context.inReplyTo,
			} as never;
			await context.append( { type: 'message', message } );
			context.emit( {
				type: 'message',
				timestamp: '',
				message: { type: 'message_end', message },
			} );
			return { status: 'success' };
		},
	} );
	try {
		const chats = new LiveChats( () => {} );
		const history: LoadedAiSession[ 'entries' ] = [];
		vi.spyOn( chats, 'read' ).mockImplementation(
			async () => ( { entries: [ ...history ] } ) as never
		);
		vi.spyOn( chats, 'takeLease' ).mockResolvedValue( undefined );
		vi.spyOn( chats, 'releaseLease' ).mockResolvedValue( undefined );
		vi.spyOn( chats, 'append' ).mockImplementation( async ( _id, entry ) => {
			const id = String( history.length );
			history.push( { ...entry, id, parentId: null, timestamp: '' } );
			return id;
		} );
		runTurn.mockReset().mockImplementation( ( config ) => ( {
			result: config
				.append( {
					type: 'message',
					message: { role: 'assistant', ...config.attribution },
				} )
				.then( () => ( {} ) ),
		} ) );
		const emit = vi.fn();
		const runs = new LiveAgentRuns( chats, { name: 'wp-cli', url: '/wp-cli' }, emit );
		runs.setSignIn( {
			token: 'test',
			user: { id: 7, email: 'user@example.test', displayName: 'Test' },
			expiresAt: Date.now() + 60_000,
		} );
		await chats.appendCustom( 'chat', 'studio.chat_members', {
			members: [ STUDIO_AGENT ],
		} );
		for ( const [ id, mentions, expected ] of [
			[ 'plain', undefined, [ STUDIO_AGENT.id ] ],
			[ 'editor', [ mention( editor.id ) ], [ editor.id ] ],
			[
				'both',
				[ mention( editor.id ), mention( STUDIO_AGENT.id ) ],
				[ STUDIO_AGENT.id, editor.id ],
			],
		] as const ) {
			runTurn.mockClear();
			emit.mockClear();
			await runs.continueSession( 'chat', 'Build', {
				turnId: id,
				mentions: mentions && [ ...mentions ],
			} );
			await vi.waitFor( () =>
				expect(
					emit.mock.calls.some( ( [ update ] ) => update.event.type === 'turn.completed' )
				).toBe( true )
			);
			expect(
				history
					.filter(
						( entry ) =>
							entry.type === 'message' &&
							'inReplyTo' in entry.message &&
							entry.message.inReplyTo === id
					)
					.map(
						( entry ) => ( entry as { message: { author: { id: string } } } ).message.author.id
					)
			).toEqual( expected );
		}
		expect(
			history
				.filter(
					( entry ) => entry.type === 'custom' && entry.customType === 'studio.chat_members'
				)
				.at( -1 )
		).toMatchObject( {
			data: { members: expect.arrayContaining( [ editor ] ) },
		} );
		expect( runTurn ).not.toHaveBeenCalledWith(
			expect.objectContaining( {
				attribution: expect.objectContaining( {
					author: expect.objectContaining( { id: editor.id } ),
				} ),
			} )
		);
		expect( seen.at( -1 )?.at( -1 ) ).toBe( STUDIO_AGENT.id );
		expect(
			emit.mock.calls.some(
				( [ update ] ) =>
					update.event.type === 'message' && update.event.message.message?.author?.id === editor.id
			)
		).toBe( true );
	} finally {
		unregister();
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
