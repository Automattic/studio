// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSiteConversation, listSiteConversations } from '../conversations';

const refreshHeaders = vi.fn( async () => ( { Authorization: 'Basic fresh' } ) );

vi.mock( '../agent', () => ( {
	resolveSiteAgentAuth: vi.fn( async () => ( {
		origin: 'https://acme.test',
		endpoint: 'https://acme.test/wp-json/agents-api/v1/agent/editor/a2a',
		headers: { Authorization: 'Basic cached' },
		refreshHeaders,
	} ) ),
} ) );

const json = ( body: unknown, status = 200 ) =>
	new Response( JSON.stringify( body ), {
		status,
		headers: { 'Content-Type': 'application/json' },
	} );

describe( 'site conversations', () => {
	const fetchMock = vi.fn< typeof fetch >();

	beforeEach( () => {
		vi.stubGlobal( 'fetch', fetchMock );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
		fetchMock.mockReset();
		refreshHeaders.mockClear();
	} );

	it( 'lists the site’s conversations, naming each by its title or its metadata', async () => {
		fetchMock.mockResolvedValueOnce(
			json( {
				sessions: [
					{
						session_id: 'one',
						agent_slug: 'bot',
						title: '',
						scope: 'discord:1',
						message_count: 6,
						last_activity_at: '2026-12-12 13:59:45',
						created_at: '2026-12-12 13:39:34',
						context: 'chat',
						metadata: { platform: 'discord', title: 'Kitchen ticket', unknown: { a: 1 } },
					},
					{ session_id: 'two', title: 'Plain', created_at: '2026-12-11 10:00:00' },
				],
			} )
		);

		await expect( listSiteConversations( 'deploy@acme.test:/srv/site' ) ).resolves.toEqual( [
			{
				id: 'one',
				title: 'Kitchen ticket',
				source: 'Discord',
				messageCount: 6,
				createdAt: '2026-12-12T13:39:34.000Z',
				updatedAt: '2026-12-12T13:59:45.000Z',
			},
			{
				id: 'two',
				title: 'Plain',
				source: undefined,
				messageCount: undefined,
				createdAt: '2026-12-11T10:00:00.000Z',
				updatedAt: '2026-12-11T10:00:00.000Z',
			},
		] );
		const [ url, init ] = fetchMock.mock.calls[ 0 ];
		expect( url ).toBe(
			'https://acme.test/wp-json/wp-abilities/v1/abilities/agents/list-conversation-sessions/run'
		);
		expect( init ).toMatchObject( {
			method: 'POST',
			headers: { Authorization: 'Basic cached', 'Content-Type': 'application/json' },
			body: JSON.stringify( { input: { limit: 50 } } ),
		} );
	} );

	it( 'reads a conversation’s messages with their authors', async () => {
		fetchMock.mockResolvedValueOnce(
			json( {
				session: {
					messages: [
						{
							id: 'discord:1',
							role: 'user',
							content: 'Ok',
							metadata: {
								author_id: '5323',
								author_display_name: 'chubes',
								created_at: '2026-12-12T07:27:32.986Z',
								attachments: [],
							},
						},
						{ id: 'discord:2', role: 'assistant', content: '**Done**', metadata: {} },
						{ role: 'tool', content: 'hidden' },
					],
				},
			} )
		);

		await expect( getSiteConversation( 'site', 'one' ) ).resolves.toEqual( {
			id: 'one',
			title: 'Ok',
			source: undefined,
			messages: [
				{
					id: 'discord:1',
					role: 'user',
					content: 'Ok',
					author: 'chubes',
					createdAt: '2026-12-12T07:27:32.986Z',
				},
				{
					id: 'discord:2',
					role: 'assistant',
					content: '**Done**',
					author: undefined,
					createdAt: undefined,
				},
			],
		} );
		expect( fetchMock.mock.calls[ 0 ][ 1 ]?.body ).toBe(
			JSON.stringify( { input: { session_id: 'one' } } )
		);
	} );

	it( 'refreshes the credentials once when the site rejects them', async () => {
		fetchMock
			.mockResolvedValueOnce( json( { code: 'rest_forbidden' }, 401 ) )
			.mockResolvedValueOnce( json( { sessions: [] } ) );

		await expect( listSiteConversations( 'site' ) ).resolves.toEqual( [] );
		expect( refreshHeaders ).toHaveBeenCalledTimes( 1 );
		expect( fetchMock.mock.calls[ 1 ][ 1 ]?.headers ).toMatchObject( {
			Authorization: 'Basic fresh',
		} );
	} );

	it( 'gives up after one refresh', async () => {
		fetchMock.mockImplementation( async () => json( { code: 'rest_forbidden' }, 401 ) );

		await expect( listSiteConversations( 'site' ) ).rejects.toThrow( /credentials/ );
		expect( refreshHeaders ).toHaveBeenCalledTimes( 1 );
		expect( fetchMock ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'says when the site doesn’t share conversations', async () => {
		fetchMock.mockResolvedValueOnce( json( { code: 'rest_no_route' }, 404 ) );

		await expect( listSiteConversations( 'site' ) ).rejects.toThrow( /Update the site/ );
	} );
} );
