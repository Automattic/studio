import { describe, expect, it, vi } from 'vitest';
import {
	MESSAGE_SEARCH_RESULT_LIMIT,
	SearchableMessageCache,
	searchMessagesInSessions,
} from './message-search';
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

	it( 'uses a persisted prompt’s original input id for navigation', async () => {
		const entries = [ user( 'stored-entry', { inputId: 'original-input', text: 'Find this' } ) ];
		expect( await searchMessagesInSessions( 'find', [ session ], async () => entries ) ).toEqual( [
			{ sessionId: 'chat', entryId: 'original-input', snippet: 'Find this' },
		] );
	} );

	it( 'includes archived chats and returns one extra result to signal the limit', async () => {
		const entries = Array.from( { length: 30 }, ( _, index ) =>
			user( String( index ), { text: 'Find this' } )
		);
		const read = vi.fn( async () => entries );
		const results = await searchMessagesInSessions(
			'find',
			[ { id: 'archived', archived: true }, session, { id: 'next' } ],
			read
		);
		expect( results ).toHaveLength( MESSAGE_SEARCH_RESULT_LIMIT + 1 );
		expect( results[ 0 ]?.sessionId ).toBe( 'archived' );
		expect( results[ 0 ]?.entryId ).toBe( '29' );
		expect( read ).toHaveBeenCalledExactlyOnceWith( { id: 'archived', archived: true } );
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

	it( 'evicts old cached messages and discards a changed version', () => {
		const cache = new SearchableMessageCache( 600 );
		const messages = [ { entryId: 'one', text: 'A short message', normalized: 'a short message' } ];
		cache.set( 'one', '1', messages );
		cache.set( 'two', '1', messages );
		expect( cache.get( 'one', '1' ) ).toBe( messages );
		cache.set( 'three', '1', messages );
		expect( cache.get( 'two', '1' ) ).toBeUndefined();
		expect( cache.get( 'one', '2' ) ).toBeUndefined();
		expect( cache.get( 'three', '1' ) ).toBe( messages );
	} );

	it( 'retains earlier chats when one search scans more than the cache can hold', () => {
		const cache = new SearchableMessageCache( 600 );
		const messages = [ { entryId: 'one', text: 'A short message', normalized: 'a short message' } ];
		const first = cache.beginSearch();
		cache.set( 'one', '1', messages, first );
		cache.set( 'two', '1', messages, first );
		cache.set( 'three', '1', messages, first );
		const next = cache.beginSearch();
		expect( cache.get( 'one', '1', next ) ).toBe( messages );
		expect( cache.get( 'two', '1', next ) ).toBe( messages );
		expect( cache.get( 'three', '1', next ) ).toBeUndefined();
	} );
} );
