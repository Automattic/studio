import { expect, it, vi } from 'vitest';
import { RemoteSiteError } from '../errors';
import { isSiteConversationAction, runSiteConversationAction } from '../site-conversation-actions';
import type { RunAbility } from '../site-members';

const job = 'Check for unpaid invoices.';
const create = ( ability: RunAbility, name = 'Lédger Bot' ) =>
	runSiteConversationAction( 'createBot', { name, job }, ability );

it( 'checks site-wide access and writes both sections for the newly created bot', async () => {
	const ability = vi
		.fn< RunAbility >()
		.mockResolvedValueOnce( { users: [] } )
		.mockResolvedValueOnce( { agent_id: 42 } )
		.mockResolvedValue( { success: true } );
	expect( isSiteConversationAction( 'createBot' ) ).toBe( true );
	await expect( create( ability ) ).resolves.toEqual( { success: true } );
	const memory = { agent_id: 42, file: 'SOUL.md', mode: 'set' };
	expect( ability.mock.calls ).toEqual( [
		[ 'agents/list-agent-users', { agent: '*' } ],
		[ 'datamachine/create-agent', { agent_slug: 'ledger-bot', agent_name: 'Lédger Bot' } ],
		[
			'datamachine/update-agent-memory',
			{ ...memory, section: 'Identity', content: 'You are **Lédger Bot**.' },
		],
		[ 'datamachine/update-agent-memory', { ...memory, section: 'Job', content: job } ],
	] );
} );

it( 'retries a conflicting slug, using bot for a name without Latin letters', async () => {
	const name = '会計';
	const ability = vi
		.fn< RunAbility >()
		.mockResolvedValueOnce( { users: [] } )
		.mockResolvedValueOnce( { error: 'agent_slug_conflict' } )
		.mockResolvedValueOnce( { error: 'agent_slug_conflict' } )
		.mockResolvedValueOnce( { agent_id: 42 } )
		.mockResolvedValue( { success: true } );
	await create( ability, name );
	expect(
		ability.mock.calls.filter( ( [ ability ] ) => ability === 'datamachine/create-agent' )
	).toEqual(
		[ 'bot', 'bot-2', 'bot-3' ].map( ( agent_slug ) => [
			'datamachine/create-agent',
			{ agent_slug, agent_name: name },
		] )
	);
} );

it( 'creates nothing when the site refuses site-wide access', async () => {
	const ability = vi.fn< RunAbility >().mockResolvedValue( { error: 'agents_access_forbidden' } );
	await expect( create( ability ) ).rejects.toThrow(
		new RemoteSiteError( 'Your WordPress account can’t do this on the site.', 'site_bot_create' )
	);
	expect( ability.mock.calls ).toEqual( [ [ 'agents/list-agent-users', { agent: '*' } ] ] );
} );

const skill = {
	name: 'invoices',
	description: 'Checks invoices.',
	instructions: 'Read the ledger.',
};

it( 'reads a bot with no Job section and loads the instructions for its own skill', async () => {
	const shared = [
		{ name: 'reports', description: 'Writes reports.', picked: false, available: true },
	];
	const ability = vi
		.fn< RunAbility >()
		.mockResolvedValueOnce( { users: [] } )
		.mockResolvedValueOnce( { agent: { agent_id: 42, agent_name: 'Ledger' } } )
		.mockResolvedValueOnce( { error: 'agent_memory_read_failed' } )
		.mockResolvedValueOnce( { own: [ { name: skill.name } ], shared } )
		.mockResolvedValueOnce( skill );
	expect( isSiteConversationAction( 'readBot' ) ).toBe( true );
	await expect(
		runSiteConversationAction( 'readBot', { agent: 'ledger' }, ability )
	).resolves.toEqual( {
		job: '',
		ownSkills: [ skill ],
		shared,
	} );
	expect( ability.mock.calls ).toEqual( [
		[ 'agents/list-agent-users', { agent: '*' } ],
		[ 'datamachine/get-agent', { agent: 'ledger' } ],
		[ 'datamachine/get-agent-memory', { agent_id: 42, file: 'SOUL.md', section: 'Job' } ],
		[ 'datamachine/list-agent-skills', { agent: 'ledger' } ],
		[ 'datamachine/get-agent-skill', { agent: 'ledger', name: 'invoices' } ],
	] );
} );

it( 'writes only the changed Job section and skills', async () => {
	const agent = { agent_id: 42, agent_name: 'Ledger' };
	const ability = vi
		.fn< RunAbility >()
		.mockResolvedValueOnce( { users: [] } )
		.mockResolvedValueOnce( { agent } )
		.mockResolvedValueOnce( { success: true } )
		.mockResolvedValueOnce( { agent } )
		.mockResolvedValueOnce( { name: 'invoices' } )
		.mockResolvedValueOnce( { name: 'old' } );
	expect( isSiteConversationAction( 'updateBot' ) ).toBe( true );
	await expect(
		runSiteConversationAction(
			'updateBot',
			{
				agent: 'ledger',
				changes: JSON.stringify( {
					job,
					sharedSkills: [ 'reports' ],
					ownSkills: { save: [ skill ], remove: [ 'old' ] },
				} ),
			},
			ability
		)
	).resolves.toEqual( { success: true } );
	expect( ability.mock.calls ).toEqual( [
		[ 'agents/list-agent-users', { agent: '*' } ],
		[ 'datamachine/get-agent', { agent: 'ledger' } ],
		[
			'datamachine/update-agent-memory',
			{ agent_id: 42, file: 'SOUL.md', section: 'Job', mode: 'set', content: job },
		],
		[
			'datamachine/update-agent',
			{ agent: 'ledger', skill_policy: { mode: 'explicit', allowed: [ 'reports' ] } },
		],
		[ 'datamachine/save-agent-skill', { agent: 'ledger', ...skill } ],
		[ 'datamachine/delete-agent-skill', { agent: 'ledger', name: 'old' } ],
	] );
} );

it( 'changes nothing when the site refuses site-wide access', async () => {
	const ability = vi.fn< RunAbility >().mockResolvedValue( { error: 'agents_access_forbidden' } );
	await expect(
		runSiteConversationAction(
			'updateBot',
			{
				agent: 'ledger',
				changes: JSON.stringify( { job } ),
			},
			ability
		)
	).rejects.toThrow( 'Your WordPress account can’t do this on the site.' );
	expect( ability.mock.calls ).toEqual( [ [ 'agents/list-agent-users', { agent: '*' } ] ] );
} );

it.each( [
	{
		outcome: 'deleted',
		lookup: { agent: { agent_id: 42, agent_name: 'Ledger' } },
		result: { success: true },
	},
	{ outcome: 'already gone', lookup: { error: 'agent_not_found' } },
	{
		outcome: 'no permission',
		lookup: { agent: { agent_id: 42, agent_name: 'Ledger' } },
		result: { error: 'ability_invalid_permissions' },
	},
] )( 'deletes a live bot: $outcome', async ( { outcome, lookup, result } ) => {
	const ability = vi
		.fn< RunAbility >()
		.mockResolvedValueOnce( { users: [] } )
		.mockResolvedValueOnce( lookup )
		.mockResolvedValueOnce( result );
	expect( isSiteConversationAction( 'deleteBot' ) ).toBe( true );
	const deletion = runSiteConversationAction( 'deleteBot', { agent: 'ledger' }, ability );
	if ( outcome === 'no permission' ) {
		await expect( deletion ).rejects.toMatchObject( {
			code: 'site_bot_delete',
			message: 'Your WordPress account can’t do this on the site.',
		} );
	} else {
		await expect( deletion ).resolves.toEqual(
			result ?? { success: true, message: 'This bot is no longer on the site.' }
		);
	}
	expect( ability.mock.calls ).toEqual( [
		[ 'agents/list-agent-users', { agent: '*' } ],
		[ 'datamachine/get-agent', { agent: 'ledger' } ],
		...( result ? [ [ 'datamachine/delete-agent', { agent_id: 42, delete_files: true } ] ] : [] ),
	] );
} );

it( 'cleans up only the bot it created and reports the first failure', async () => {
	const ability = vi
		.fn< RunAbility >()
		.mockResolvedValueOnce( { users: [] } )
		.mockResolvedValueOnce( { agent_id: 42 } )
		.mockResolvedValueOnce( { success: true } )
		.mockResolvedValueOnce( { error: 'rest_ability_not_found' } )
		.mockRejectedValueOnce( new Error( 'Cleanup failed' ) );
	await expect( create( ability ) ).rejects.toThrow( 'The site needs Data Machine to add a bot.' );
	expect( ability.mock.lastCall ).toEqual( [
		'datamachine/delete-agent',
		{ agent_id: 42, delete_files: true },
	] );
} );
