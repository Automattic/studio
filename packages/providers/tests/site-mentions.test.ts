import { expect, it, vi } from 'vitest';
import { runConversationAction } from '../wpcom/sites/agent';

it.each( [ null, { id: '42', name: 'general' }, { id: '42', name: null } ] )(
	'reads mentions with channel %j',
	async ( channel ) => {
		const fetch = vi.spyOn( globalThis, 'fetch' ).mockResolvedValueOnce(
			Response.json( {
				body: {
					data: {
						mentions: [
							{
								session_id: 'chat',
								session_title: 'Lunch',
								channel,
								message_id: 'message',
								author: { author_id: 3, author_display_name: 'Rich', author_is_bot: false },
								preview: 'Hi!',
								created_gmt: '2026-12-22 21:30:18',
							},
						],
					},
				},
			} )
		);
		try {
			const after_gmt = '2026-12-22 21:30:00';
			await expect(
				runConversationAction( { token: 'test', blogId: 1 }, 'listMentions', {
					after_gmt,
					limit: '100',
				} )
			).resolves.toEqual( [
				{
					conversationId: 'chat',
					conversationTitle: 'Lunch',
					channel: channel && { id: '42', name: channel.name ?? '' },
					messageId: 'message',
					author: { id: '3', displayName: 'Rich', isBot: false },
					preview: 'Hi!',
					createdAt: '2026-12-22T21:30:18Z',
				},
			] );
			expect( JSON.parse( String( fetch.mock.calls[ 0 ][ 1 ]?.body ) ) ).toMatchObject( {
				path: '/wp-abilities/v1/abilities/agents/list-mentions/run/',
				body: JSON.stringify( { input: { after_gmt, limit: 100 } } ),
			} );
		} finally {
			fetch.mockRestore();
		}
	}
);

it.each( [ 'rest_no_route', 'rest_ability_not_found' ] )(
	'quietly handles a missing mentions ability (%s)',
	async ( code ) => {
		const fetch = vi
			.spyOn( globalThis, 'fetch' )
			.mockResolvedValueOnce( Response.json( { body: { code } } ) );
		try {
			await expect(
				runConversationAction( { token: 'test', blogId: 1 }, 'listMentions', {} )
			).resolves.toBeNull();
		} finally {
			fetch.mockRestore();
		}
	}
);
