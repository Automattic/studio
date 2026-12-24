// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { wpcomSites } from '../index';

afterEach( () => {
	vi.unstubAllGlobals();
} );

const ABILITIES = '/wp-abilities/v1/abilities/agents/';

it( 'lists the channels the user can invite people to on a WordPress.com site', async () => {
	const channel = { id: 1, name: 'Kitchen', connector: '', kind: 'channel' };
	const invite = {
		id: 9,
		channel_id: 1,
		agents: [ 'helper' ],
		role: 'subscriber',
		email: 'dana@example.com',
		expires_gmt: '2099-01-02 12:00:00',
	};
	const calls: string[] = [];
	const answer = ( path: string, input: { channel_id?: number; cursor?: number } ) => {
		if ( path === '/wp/v2/users/me' ) {
			return { data: { capabilities: { manage_options: true } } };
		}
		switch ( path.slice( ABILITIES.length ) ) {
			case 'list-accessible-agents/run/':
				return { data: { agents: [ { slug: 'helper', label: 'Helper' } ] } };
			case 'list-channels/run/':
				return {
					data: input.cursor
						? { channels: [ { ...channel, id: 3, connector: 'slack' } ], next_cursor: null }
						: { channels: [ channel, { ...channel, id: 2 } ], next_cursor: 2 },
				};
			default:
				return input.channel_id === 1
					? { data: { invites: [ invite ] } }
					: { error: 'agents_invite_forbidden', message: 'No.' };
		}
	};
	vi.stubGlobal( 'fetch', async ( url: string, init: RequestInit ) => {
		const query = new URL( url ).searchParams;
		const sent = init.body ? JSON.parse( String( init.body ) ) : undefined;
		const path = sent?.path ?? query.get( 'path' );
		const { input = {} } = JSON.parse( sent?.body ?? query.get( 'query' ) );
		calls.push( `${ sent ? 'POST' : 'GET' } ${ path }` );
		return Response.json( { code: 200, body: answer( path, input ) } );
	} );

	await expect(
		wpcomSites.action!( { token: 'secret' } as never, 'invites', { site: '123' } )
	).resolves.toEqual( {
		agents: [ { id: 'helper', name: 'Helper' } ],
		canInviteToAll: true,
		emailOnly: true,
		channels: [ { id: 1, name: 'Kitchen' } ],
		invites: [ invite ],
	} );
	expect( calls ).toContain( `GET ${ ABILITIES }list-invites/run/` );
} );
