// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { RemoteSiteError } from '../../../errors';
import { getSiteConversation, listSiteConversations } from '../../browser';

const auth = { token: 'wpcom-token', blogId: 123 };
const list = () => listSiteConversations( auth );
const read = () => getSiteConversation( auth, 'thread/1' );
const runtimeId = 'u7-b1208c172e2d8f4cf2683de3771068f3';
const context = '<studio-context>\nHidden site context\n</studio-context>';
const listPath = '?limit=50&offset=0';
const readPath = '/thread%2F1?cursor=0&limit=100';

afterEach( () => vi.unstubAllGlobals() );

it.each( [
	{
		name: 'maps summaries with the runtime conversation ID and cleans their titles',
		request: list,
		path: listPath,
		body: {
			sessions: [
				{
					session_id: 'thread/1',
					message_count: 2,
					created_at: '2026-12-12 13:39:34',
					last_activity_at: '2026-12-12 13:59:45',
					title: `${ context }\n\nPlanning`,
					metadata: {
						platform: 'slack',
						runtime_conversation: 'legacy-id',
						wp_coding_agents_runtime: { conversation: runtimeId },
					},
				},
				{
					session_id: 'no-prompt',
					metadata: { title: context },
				},
			],
		},
		expected: [
			{
				id: 'thread/1',
				title: 'Planning',
				source: 'Slack',
				messageCount: 2,
				runtimeConversationId: runtimeId,
				createdAt: '2026-12-12T13:39:34.000Z',
				updatedAt: '2026-12-12T13:59:45.000Z',
			},
			{
				id: 'no-prompt',
				title: 'Untitled conversation',
				createdAt: '1970-01-01T00:00:00.000Z',
				updatedAt: '1970-01-01T00:00:00.000Z',
			},
		],
	},
	{
		name: 'maps messages with authors and dates',
		request: read,
		path: readPath,
		body: {
			session: {
				title: `${ context }\nPlanning`,
				metadata: { platform: 'slack', wp_coding_agents_runtime: { conversation: runtimeId } },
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
			runtimeConversationId: runtimeId,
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
