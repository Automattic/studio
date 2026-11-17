import { describe, expect, it, vi } from 'vitest';
import { searchMessagesInSessions } from './message-search';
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
	it( 'matches visible text, notes and filenames without returning the rest of a message', async () => {
		const entries = [
			user( 'note', {
				text: '1 annotation submitted',
				visualAnnotations: [ { comment: 'Add apricot to the card' } ],
				attachments: [ { name: 'menu.pdf' } ],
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
				entryId: 'answer',
				snippet: expect.stringMatching( /^….*Use apricot in the card and check the menu\.$/ ),
			},
			{ sessionId: 'chat', entryId: 'note', snippet: 'Add apricot to the card menu.pdf' },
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
				entryId: 'question',
				snippet: 'What color should the sidebar be? Lavender',
			},
		] );
	} );

	it( 'skips archived chats and caps results before reading more chats', async () => {
		const entries = Array.from( { length: 30 }, ( _, index ) =>
			user( String( index ), { text: 'Find this' } )
		);
		const read = vi.fn( async () => entries );
		const results = await searchMessagesInSessions(
			'find',
			[ { id: 'archived', archived: true }, session, { id: 'next' } ],
			read
		);
		expect( results ).toHaveLength( 20 );
		expect( results[ 0 ]?.entryId ).toBe( '29' );
		expect( read ).toHaveBeenCalledExactlyOnceWith( session );
	} );
} );
