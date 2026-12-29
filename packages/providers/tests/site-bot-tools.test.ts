// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { runSiteConversationAction } from '../site-conversation-actions';

const run = (
	action: 'botTools' | 'setBotTools',
	ability: Parameters< typeof runSiteConversationAction >[ 2 ],
	policy: unknown = null
) =>
	runSiteConversationAction(
		action,
		{ agent: 'ledger', policy: JSON.stringify( policy ) },
		ability,
		async () => true
	);
const readonly = { mode: 'allow', tools: [ 'read' ], categories: [ 'readonly' ] };

it( 'reads a bot’s tools and changes nothing else about it', async () => {
	const ability = vi.fn( async () => ( {
		agent: { agent_config: { model: 'x', tool_policy: readonly } },
	} ) );
	expect( await run( 'botTools', ability ) ).toEqual( { policy: readonly } );
	await run( 'setBotTools', ability, readonly );
	await run( 'setBotTools', ability, null );
	expect( ability.mock.calls ).toEqual( [
		[ 'datamachine/get-agent', { agent: 'ledger' } ],
		[ 'datamachine/update-agent', { agent: 'ledger', tool_policy: readonly } ],
		[ 'datamachine/update-agent', { agent: 'ledger', tool_policy: {} } ],
	] );
	expect( await run( 'botTools', async () => ( { agent: { agent_config: [] } } ) ) ).toEqual( {
		policy: null,
	} );
} );

it.each( [
	[ 'rest_ability_cannot_execute', 'Your WordPress account can’t do this on the site.' ],
	[ 'rest_ability_not_found', 'The site needs Data Machine to choose a bot’s tools.' ],
	[ 'invalid_agent_update', 'Update Data Machine on the site to change a bot’s tools.' ],
	[ 'agent_not_found', 'This bot is no longer on the site.' ],
] )( 'explains %s', async ( error, message ) => {
	await expect( run( 'setBotTools', async () => ( { error } ) ) ).rejects.toThrow( message );
} );
