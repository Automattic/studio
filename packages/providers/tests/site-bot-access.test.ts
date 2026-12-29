// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { isSiteConversationAction, runSiteConversationAction } from '../site-conversation-actions';
import type { SiteMemberAction } from '../types';

const grant = ( agent_id: string, user_id: number, role: string ) => ( {
	agent_id,
	user_id,
	role,
	workspace_id: null,
} );
const run = (
	action: SiteMemberAction,
	ability: Parameters< typeof runSiteConversationAction >[ 2 ]
) =>
	runSiteConversationAction( action, { agent: 'helper', user_id: '5' }, ability, async () => true );

it( 'lists distinct people who can chat and marks site-wide grants', async () => {
	const ability = vi
		.fn()
		.mockResolvedValueOnce( {
			users: [
				grant( 'helper', 5, 'admin' ),
				grant( 'helper', 7, 'operator' ),
				grant( 'helper', 9, 'viewer' ),
			],
		} )
		.mockResolvedValueOnce( {
			users: [ grant( '*', 7, 'operator' ), grant( '*', 11, 'operator' ) ],
		} );
	expect( isSiteConversationAction( 'listAgentUsers' ) ).toBe( true );
	await expect( run( 'listAgentUsers', ability ) ).resolves.toEqual( {
		people: [
			{ id: '5', allBots: false },
			{ id: '7', allBots: true },
			{ id: '11', allBots: true },
		],
	} );
	expect( ability.mock.calls ).toEqual( [
		[ 'agents/list-agent-users', { agent: 'helper' } ],
		[ 'agents/list-agent-users', { agent: '*' } ],
	] );
} );

it( 'still lists the bot’s own grants when the site-wide list is refused', async () => {
	const ability = vi
		.fn()
		.mockResolvedValueOnce( { users: [ grant( 'helper', 5, 'operator' ) ] } )
		.mockResolvedValueOnce( { error: 'ability_invalid_permissions' } );
	await expect( run( 'listAgentUsers', ability ) ).resolves.toEqual( {
		people: [ { id: '5', allBots: false } ],
	} );
} );

it( 'revokes the grant for just the given bot and person', async () => {
	const ability = vi.fn().mockResolvedValue( { revoked: true } );
	expect( isSiteConversationAction( 'revokeAgentAccess' ) ).toBe( true );
	await expect( run( 'revokeAgentAccess', ability ) ).resolves.toEqual( { success: true } );
	expect( ability.mock.calls ).toEqual( [
		[ 'agents/revoke-agent-access', { agent: 'helper', user_id: 5 } ],
	] );
} );

it.each( [
	[
		'listAgentUsers',
		{ error: 'ability_invalid_permissions' },
		'Your WordPress account can’t do this',
	],
	[ 'grantAgentAccess', { error: 'rest_ability_not_found' }, 'Update the site’s Agents API' ],
	[
		'revokeAgentAccess',
		{ error: 'agents_access_last_admin' },
		'You can’t remove the bot’s last admin.',
	],
	[ 'revokeAgentAccess', { revoked: false }, 'The site didn’t complete the request.' ],
] as const )( 'explains refused access requests (%s, %j)', async ( action, result, message ) => {
	await expect( run( action, async () => result ) ).rejects.toThrow( message );
} );
