// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { runSiteAbility } from '../site-abilities';
import { runSiteMemberAction } from '../site-members';

it( 'lists people and bots with what applies to each bot', async () => {
	const output = {
		can_update: false,
		pause: null,
		members: [
			{ member: 'user:5', name: 'Dana', avatar_url: 'https://acme.test/dana.png' },
			{ member: 'agent:helper', name: 'Helper', policy: { respond: 'always', other: 'ignore' } },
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
			},
		],
	} );
} );

it( 'keeps settings Studio doesn’t show, and sends what the user typed as data', async () => {
	const policy = { who: [ 'owner' ], respond: 'always', criteria: "x' ); system( 'id' ); //" };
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

it.each( [
	[ { members: [ { member: 'user:5' } ] }, 'Update the site’s Agents API' ],
	[ { error: 'ability_invalid_permissions' }, 'Your WordPress account can’t do this' ],
	[ undefined, 'The site didn’t complete the request.' ],
] )( 'says why the site refused (%j)', async ( output, message ) => {
	await expect(
		runSiteMemberAction( 'members', { conversation: 'c1' }, async () => output )
	).rejects.toThrow( message );
} );
