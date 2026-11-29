import { describe, expect, it, vi } from 'vitest';
import { MESSAGE_SEARCH_RESULT_LIMIT, searchMessagesInSessions } from './message-search';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

const user = ( id: string, data: Record< string, unknown > ) =>
	( {
		type: 'custom',
		customType: 'studio.user_prompt',
		id,
		data: { source: 'prompt', ...data },
	} ) as SessionEntry;
const session = { id: 'chat' };

describe( 'searching saved messages', () => {
	it( 'preserves literal filenames in assistant text, code spans and blocks', async () => {
		const entries = [
			{
				type: 'message',
				id: 'answer',
				message: {
					role: 'assistant',
					content: [
						{
							type: 'text',
							text: 'Edit **`theme__draft.css`**, ``__init__.py``, raw__name.css, and:\n```css\n.button__icon {}\n```',
						},
					],
				},
			} as SessionEntry,
		];
		for ( const query of [ 'theme__draft.css', '__init__.py', 'raw__name.css', 'button__icon' ] ) {
			expect( await searchMessagesInSessions( query, [ session ], async () => entries ) ).toEqual( [
				{ sessionId: 'chat', snippet: expect.stringContaining( query ) },
			] );
		}
	} );

	it( 'matches visible text, notes and filenames without returning the rest of a message', async () => {
		const entries = [
			user( 'note', {
				text: '1 annotation submitted',
				visualAnnotations: [ { comment: 'Add apricot to the card' } ],
				attachments: [ { name: 'theme__draft.css' } ],
			} ),
			{
				type: 'message',
				id: 'answer',
				message: {
					role: 'assistant',
					content: [
						{ type: 'thinking', thinking: 'unpublished apricot' },
						{
							type: 'text',
							text:
								'Intro. '.repeat( 40 ) +
								'Use **apricot** in the card and [check the menu](https://example.test/private-path).',
						},
					],
				},
			} as SessionEntry,
			{
				type: 'message',
				id: 'tool',
				message: { role: 'toolResult', content: [ { type: 'text', text: 'apricot' } ] },
			} as SessionEntry,
		];
		const read = async () => entries;
		expect( await searchMessagesInSessions( ' APRICOT  card ', [ session ], read ) ).toEqual( [
			{
				sessionId: 'chat',
				snippet: expect.stringMatching( /^….*Use apricot in the card and check the menu\.$/ ),
			},
		] );
		expect( await searchMessagesInSessions( 'theme__draft.css', [ session ], read ) ).toEqual( [
			{ sessionId: 'chat', snippet: 'Add apricot to the card theme__draft.css' },
		] );
		for ( const hidden of [ 'unpublished', 'private-path', 'annotation submitted' ] ) {
			expect( await searchMessagesInSessions( hidden, [ session ], read ) ).toEqual( [] );
		}
	} );

	it( 'finds recorded answers at their question', async () => {
		const entries = [
			{
				type: 'custom',
				customType: 'studio.agent_question',
				id: 'question',
				data: { question: 'What color should the sidebar be?', options: [] },
			} as SessionEntry,
			user( 'answer', { text: 'Lavender', source: 'ask_user' } ),
		];
		expect(
			await searchMessagesInSessions( 'lavender', [ session ], async () => entries )
		).toEqual( [
			{
				sessionId: 'chat',
				snippet: 'What color should the sidebar be? Lavender',
			},
		] );
	} );

	it( 'counts distinct chats toward the limit', async () => {
		const sessions = Array.from( { length: 30 }, ( _, index ) => ( { id: String( index ) } ) );
		const entries = [
			user( 'one', { text: 'First match' } ),
			user( 'two', { text: 'Latest match' } ),
		];
		const results = await searchMessagesInSessions( 'match', sessions, async () => entries );
		expect( results ).toEqual(
			sessions
				.slice( 0, MESSAGE_SEARCH_RESULT_LIMIT + 1 )
				.map( ( { id } ) => ( { sessionId: id, snippet: 'Latest match' } ) )
		);
	} );

	it( 'stops looking in other chats when a search is cancelled', async () => {
		const controller = new AbortController();
		const read = vi.fn( async () => {
			controller.abort();
			return [ user( 'one', { text: 'Find this' } ) ];
		} );
		await expect(
			searchMessagesInSessions( 'find', [ session, { id: 'next' } ], read, controller.signal )
		).rejects.toMatchObject( { name: 'AbortError' } );
		expect( read ).toHaveBeenCalledTimes( 1 );
	} );
} );
