// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { runSiteInviteAction } from '../site-invites';
import { sshInviteAccess } from '../ssh/invites';

it( 'sends what the user typed as data, never as PHP', async () => {
	const name = "Team' ); system( 'id' ); //";
	const runPhp = vi.fn( async ( _php: string ) => ( { channel: { id: 3, name } } ) );
	await expect(
		runSiteInviteAction( 'createChannel', { name, agents: 'helper' }, sshInviteAccess( runPhp ) )
	).resolves.toEqual( { id: 3, name } );
	const php = runPhp.mock.calls[ 0 ][ 0 ];
	expect( php ).not.toContain( 'system(' );
	const encoded = php.match( /base64_decode\( '([^']+)' \)/ )![ 1 ];
	expect( JSON.parse( Buffer.from( encoded, 'base64' ).toString() ) ).toEqual( {
		name,
		agent: 'helper',
	} );
} );

it.each( [
	[ { error: 'agents_invite_forbidden' }, 'Your WordPress account can’t give people this access.' ],
	[ { error: 'outdated_agents_api' }, 'Update the site’s Agents API to invite people.' ],
	[ { error: 'rest_ability_not_found' }, 'Update the site’s Agents API to invite people.' ],
	[ undefined, 'The site didn’t complete the request.' ],
] )( 'says why the site refused (%j)', async ( output, message ) => {
	await expect(
		runSiteInviteAction(
			'createInvite',
			{ channel: '3', agents: 'helper' },
			sshInviteAccess( async () => output )
		)
	).rejects.toThrow( message );
} );
