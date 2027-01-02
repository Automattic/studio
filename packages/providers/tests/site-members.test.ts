// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { runSiteAbility } from '../site-abilities';
import { isSiteConversationAction, runSiteConversationAction } from '../site-conversation-actions';
import { runSiteMemberAction } from '../site-members';

it( 'lists people and bots with what applies to each bot', async () => {
	const output = {
		can_update: false,
		pause: null,
		members: [
			{ member: 'user:5', name: 'Dana', avatar_url: 'https://acme.test/dana.png' },
			{
				member: 'agent:helper',
				name: 'Helper',
				can_chat: false,
				policy: { respond: 'always', other: 'ignore' },
			},
			{ member: 'agent:baker', can_chat: true },
			{ member: 'agent:critic' },
		],
	};
	await expect(
		runSiteMemberAction( 'members', { conversation: 'c1' }, async () => output )
	).resolves.toEqual( {
		canUpdate: false,
		members: [
			{ type: 'person', id: '5', name: 'Dana', avatar: 'https://acme.test/dana.png' },
			{
				type: 'bot',
				id: 'helper',
				name: 'Helper',
				policy: { respond: 'always', other: 'ignore' },
				overrides: {},
				canChat: false,
			},
			{ type: 'bot', id: 'baker', name: 'baker', policy: {}, overrides: {}, canChat: true },
			{ type: 'bot', id: 'critic', name: 'critic', policy: {}, overrides: {} },
		],
	} );
} );

it( 'keeps settings Studio doesn’t show, and sends what the user typed as data', async () => {
	const policy = {
		who: [ 'owner' ],
		respond: 'future',
		criteria: "x' ); system( 'id' ); //",
		future: { enabled: true },
	};
	const runPhp = vi.fn( async ( _php: string ) => ( { success: true } ) );
	await runSiteMemberAction(
		'updateMember',
		{ conversation: 'c1', bot: 'helper', policy: JSON.stringify( policy ) },
		( name, input ) => runSiteAbility( name, input, runPhp )
	);
	const php = runPhp.mock.calls[ 0 ][ 0 ];
	expect( php ).not.toContain( 'system(' );
	const encoded = php.match( /base64_decode\( '([^']+)' \)/ )![ 1 ];
	expect( JSON.parse( Buffer.from( encoded, 'base64' ).toString() ) ).toEqual( {
		scope: { type: 'session', id: 'c1' },
		member: 'agent:helper',
		operation: 'set',
		policy,
	} );
} );

it( 'does not send addressed to a site without policy provenance', async () => {
	const run = vi
		.fn()
		.mockResolvedValue( { can_update: true, members: [ { member: 'agent:helper' } ] } );
	await expect(
		runSiteMemberAction(
			'updateMember',
			{
				conversation: 'c1',
				bot: 'helper',
				policy: JSON.stringify( { respond: 'mention', continue: 'addressed' } ),
			},
			run
		)
	).rejects.toThrow();
	expect( run.mock.calls.map( ( [ ability ] ) => ability ) ).toEqual( [ 'agents/list-members' ] );
} );

it( 'reads the main chat without editing when the channel roster is refused', async () => {
	const policy = { respond: 'future', continue: 'future' };
	const list = vi
		.fn()
		.mockResolvedValueOnce( { error: 'ability_invalid_permissions' } )
		.mockResolvedValueOnce( {
			can_update: true,
			members: [ { member: 'agent:helper', policy, overrides: policy } ],
		} );
	await expect(
		runSiteMemberAction( 'members', { conversation: 'c1', channel: '42' }, list )
	).resolves.toMatchObject( {
		canUpdate: false,
		members: [ { id: 'helper', policy, overrides: policy } ],
	} );
	expect( list.mock.calls ).toEqual( [
		[ 'agents/list-members', { scope: { type: 'channel', id: '42' } } ],
		[ 'agents/list-members', { scope: { type: 'session', id: 'c1' } } ],
	] );
} );

it( 'grants operator access without lowering the role someone has', async () => {
	const users = [
		{ user_id: 5, role: 'admin' },
		{ user_id: 7, role: 'viewer' },
	];
	const granted: unknown[] = [];
	let answer: unknown = { granted: true };
	const run = async ( name: string, input: object ) => {
		if ( name === 'agents/list-agent-users' ) return { users };
		granted.push( input );
		return answer;
	};
	const grant = ( user_id: string, runAbility: typeof run = run ) =>
		runSiteConversationAction(
			'grantAgentAccess',
			{ agent: 'helper', user_id, role: 'admin' },
			runAbility
		);
	expect( isSiteConversationAction( 'grantAgentAccess' ) ).toBe( true );
	for ( const id of [ '5', '7', '9' ] ) {
		await expect( grant( id ) ).resolves.toEqual( { success: true } );
	}
	expect( granted ).toEqual( [
		{ agent: 'helper', user_id: 7, role: 'operator' },
		{ agent: 'helper', user_id: 9, role: 'operator' },
	] );
	answer = { granted: false };
	await expect( grant( '9' ) ).rejects.toThrow( 'The site didn’t complete the request.' );
	await expect(
		grant( '9', async () => ( { error: 'ability_invalid_permissions' } ) )
	).rejects.toThrow( 'Your WordPress account can’t do this' );
} );

it( 'clears channel overrides without removing the bot', async () => {
	const run = vi.fn().mockResolvedValue( { success: true } );
	await runSiteMemberAction(
		'updateMember',
		{ conversation: 'c1', channel: '42', bot: 'helper', policy: 'null' },
		run
	);
	expect( run ).toHaveBeenCalledWith( 'agents/update-member', {
		scope: { type: 'channel', id: '42' },
		member: 'agent:helper',
		operation: 'set',
	} );
} );

it.each( [
	[ { members: [ { member: 'user:5' } ] }, 'Update the site’s Agents API' ],
	[ { error: 'ability_invalid_permissions' }, 'Your WordPress account can’t do this' ],
	[ undefined, 'The site didn’t complete the request.' ],
] )( 'says why the site refused (%j)', async ( output, message ) => {
	await expect(
		runSiteMemberAction( 'members', { conversation: 'c1' }, async () => output )
	).rejects.toThrow( message );
} );

it.each( [
	[ 'addMember', { channel: '42' }, 'user:7', { type: 'channel', id: '42' }, 'set' ],
	[ 'removeMember', {}, 'agent:helper', { type: 'session', id: 'c1' }, 'remove' ],
	[ 'removeMember', { channel: '42' }, 'user:5', { type: 'channel', id: '42' }, 'remove' ],
	[ 'removeMember', {}, 'user:5', { type: 'session', id: 'c1' }, 'remove' ],
] as const )(
	'changes who is in the right place (%s)',
	async ( action, input, member, scope, operation ) => {
		const run = vi.fn().mockResolvedValue( { success: true } );
		await runSiteMemberAction( action, { conversation: 'c1', ...input, member }, run );
		expect( run ).toHaveBeenCalledWith( 'agents/update-member', { scope, member, operation } );
	}
);
