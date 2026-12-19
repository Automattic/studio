// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { RemoteSiteError } from '../../../errors';
import { getSiteConversation, listSiteConversations } from '../../browser';

const auth = { token: 'wpcom-token', blogId: 123 };
const list = () => listSiteConversations( auth );
const read = () => getSiteConversation( auth, 'thread/1' );
const listPath = '?limit=50&offset=0';
const readPath = '/thread%2F1?cursor=0&limit=100';

afterEach( () => vi.unstubAllGlobals() );

it.each( [
	{
		name: 'maps summaries and preserves the runtime chat ID',
		request: list,
		path: listPath,
		body: {
			sessions: [
				{
					session_id: 'thread/1',
					message_count: 2,
					created_at: '2026-12-12 13:39:34',
					last_activity_at: '2026-12-12 13:59:45',
					metadata: { title: 'Planning', platform: 'slack', runtime_conversation: 'studio-chat' },
				},
			],
		},
		expected: [
			{
				id: 'thread/1',
				title: 'Planning',
				source: 'Slack',
				messageCount: 2,
				runtimeConversationId: 'studio-chat',
				createdAt: '2026-12-12T13:39:34.000Z',
				updatedAt: '2026-12-12T13:59:45.000Z',
			},
		],
	},
	{
		name: 'maps messages with authors and dates',
		request: read,
		path: readPath,
		body: {
			session: {
				title: 'Planning',
				metadata: { platform: 'slack' },
				messages: [
					{
						id: 'msg-1',
						role: 'user',
						content: 'Hello',
						metadata: { author_display_name: 'Ada', created_at: '2026-12-12 13:39:34' },
					},
					{ id: 'msg-2', role: 'assistant', content: 'Hi' },
				],
			},
		},
		expected: {
			id: 'thread/1',
			title: 'Planning',
			source: 'Slack',
			messages: [
				{
					id: 'msg-1',
					role: 'user',
					content: 'Hello',
					author: 'Ada',
					createdAt: '2026-12-12T13:39:34.000Z',
				},
				{ id: 'msg-2', role: 'assistant', content: 'Hi' },
			],
		},
	},
	{
		name: 'reports that the agent does not answer this account',
		request: list,
		path: listPath,
		status: 403,
		body: { code: 'rest_forbidden' },
		error: 'wpcom_conversations_forbidden',
	},
	{
		name: 'reports outdated agent plugins',
		request: read,
		path: readPath,
		status: 501,
		body: {},
		error: 'wpcom_conversations_unsupported',
	},
	{
		name: 'reports a site failure',
		request: list,
		path: listPath,
		status: 502,
		body: {},
		error: 'wpcom_conversations_site_failed',
	},
] )( '$name', async ( { request, path, status, body, expected, error } ) => {
	const fetchMock = vi.fn().mockResolvedValue( Response.json( body, { status } ) );
	vi.stubGlobal( 'fetch', fetchMock );

	const result = request();
	if ( error ) {
		await expect( result ).rejects.toBeInstanceOf( RemoteSiteError );
		await expect( result ).rejects.toMatchObject( { code: error } );
	} else {
		await expect( result ).resolves.toEqual( expected );
	}
	expect( fetchMock ).toHaveBeenCalledExactlyOnceWith(
		`https://public-api.wordpress.com/wpcom/v2/sites/123/ai/agent/site-agent/conversations${ path }`,
		expect.objectContaining( { method: 'GET', headers: { Authorization: 'Bearer wpcom-token' } } )
	);
} );
