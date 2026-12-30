import { expect, it, vi } from 'vitest';
import { runSiteConversationAction } from '../site-conversation-actions';
import { wpcomSites } from '../wpcom/sites';

const article = {
	id: 9,
	title: 'Rates',
	parent_id: 4,
	content: '**Annual plans**',
	modified: '2026-07-20 12:00:00',
	last_editor: { person: { id: 1, name: 'Ada' }, bot: { slug: 'helper', label: 'Copy editor' } },
};

it( 'reads the site tree and page through GET, with the UTC modification time', async () => {
	const fetch = vi
		.spyOn( globalThis, 'fetch' )
		.mockResolvedValueOnce(
			Response.json( {
				body: {
					success: true,
					tree: [
						{
							id: 4,
							title: 'Clients',
							slug: 'clients',
							children: [ { id: 9, title: 'Rates', slug: 'rates', children: [] } ],
						},
					],
				},
			} )
		)
		.mockResolvedValueOnce( Response.json( { body: { success: true, article } } ) )
		.mockResolvedValueOnce( Response.json( { body: { modified_gmt: '2026-07-20T16:00:00' } } ) );
	try {
		const auth = { token: 'test' };
		await expect( wpcomSites.action!( auth, 'knowledgePages', { site: '1' } ) ).resolves.toEqual( [
			{ id: 4, title: 'Clients', parent: 0 },
			{ id: 9, title: 'Rates', parent: 4 },
		] );
		await expect(
			wpcomSites.action!( auth, 'knowledgePage', { site: '1', page: '9' } )
		).resolves.toEqual( {
			id: 9,
			title: 'Rates',
			parent: 4,
			content: '**Annual plans**',
			modified: '2026-07-20T16:00:00Z',
			changedBy: 'Copy editor',
		} );
		expect(
			fetch.mock.calls.map( ( [ url, request ] ) => {
				const { searchParams } = new URL( String( url ) );
				return [
					request?.method ?? 'GET',
					searchParams.get( 'path' ),
					JSON.parse( searchParams.get( 'query' )! ),
				];
			} )
		).toEqual( [
			[ 'GET', '/wp-abilities/v1/abilities/intelligence/wiki-tree/run/', { input: '' } ],
			[ 'GET', '/wp-abilities/v1/abilities/intelligence/wiki-read/run/', { input: { slug: '9' } } ],
			[ 'GET', '/wp/v2/wiki/9', { _fields: 'modified_gmt' } ],
		] );
	} finally {
		fetch.mockRestore();
	}
} );

it( 'maps the person when there is no bot and rejects an unexpected page', async () => {
	const read = ( id: number ) =>
		runSiteConversationAction( 'knowledgePage', { page: '9' }, async () => ( {
			success: true,
			article: {
				...article,
				id,
				last_editor: { person: { id: 1, name: 'Ada' } },
				modified_gmt: '2026-07-20 16:00:00',
			},
		} ) );
	await expect( read( 9 ) ).resolves.toMatchObject( {
		changedBy: 'Ada',
		modified: '2026-07-20T16:00:00Z',
	} );
	await expect( read( 8 ) ).rejects.toThrow( 'Couldn’t open the page.' );
} );

it.each( [
	[ 'outdated_agents_api', 'missing' ],
	[ 'rest_ability_not_found', 'missing' ],
	[ 'ability_invalid_permissions', 'refused' ],
	[ 'rest_ability_cannot_execute', 'refused' ],
] )( 'distinguishes %s from a transport failure', async ( error, unavailable ) => {
	await expect(
		runSiteConversationAction( 'knowledgePages', {}, async () => ( { error } ) )
	).resolves.toEqual( { unavailable } );
} );
