import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SiteInvites } from '@studio/providers';

const server = {
	id: 'deploy@acme.test:/srv/www',
	name: 'Acme',
	url: 'https://acme.test',
	contentDir: '/srv/www/wp-content',
	agents: [ { id: 'helper', name: 'Helper' } ],
};

const link = 'https://acme.test/wp-login.php?action=agents-invite&token=secret';

function setup( {
	multiplayer = true,
	channels = [],
}: { multiplayer?: boolean; channels?: SiteInvites[ 'channels' ] } = {} ) {
	const connector = createFakeConnector(
		{ preferences: { multiplayer } },
		{
			listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ server ] : [] ) as never,
		}
	);
	const site: SiteInvites = {
		agents: [
			{ id: 'helper', name: 'Helper' },
			{ id: 'baker', name: 'Baker' },
		],
		canInviteToAll: true,
		channels,
		invites: [],
	};
	const failures: Error[] = [];
	let answered: Promise< void > | undefined;
	connector.runSitesAction.mockImplementation( async ( _provider, action, input = {} ) => {
		if ( action === 'invites' ) return structuredClone( site );
		if ( [ 'listChannels', 'listMentions', 'getOrganization' ].includes( action ) ) return null;
		if ( action === 'createInviteChannel' ) {
			const channel = { id: 5, name: input.name };
			site.channels.push( channel );
			return channel;
		}
		if ( action === 'cancelInvite' ) {
			site.invites = site.invites.filter( ( { id } ) => String( id ) !== input.invite );
			return { success: true };
		}
		await answered;
		const failure = failures.shift();
		if ( failure ) throw failure;
		const invite = {
			id: 9,
			channel_id: Number( input.channel ),
			agents: input.agents.split( ',' ),
			role: input.role || 'subscriber',
			email: input.email,
			expires_gmt: '2099-01-02 12:00:00',
		};
		site.invites.push( invite );
		return { invite, url: link, email_sent: !! input.email };
	} );
	const { user } = renderApp( {
		connector,
		path: `/sites/ssh:${ encodeURIComponent( server.id ) }/new`,
	} );
	const openMenu = async () =>
		user.click( await screen.findByRole( 'button', { name: 'Actions for Acme' } ) );
	const openInvites = async () => {
		await openMenu();
		await user.click( await screen.findByRole( 'menuitem', { name: 'Invite people' } ) );
		return within( await screen.findByRole( 'dialog', { name: 'Invite people to Acme' } ) );
	};
	const calls = ( action: string ) =>
		connector.runSitesAction.mock.calls.filter( ( call ) => call[ 1 ] === action );
	// Holds the site's answer to a new invite until the returned function is called.
	const holdAnswer = () => {
		let answer = () => {};
		answered = new Promise( ( resolve ) => ( answer = resolve ) );
		return answer;
	};
	return { user, connector, failures, holdAnswer, openMenu, openInvites, calls };
}

it( 'makes a link to a new channel once, even when the first invite fails, and cancels it', async () => {
	const { user, failures, openInvites, calls } = setup();
	failures.push( new Error( 'The site didn’t complete the request.' ) );
	const dialog = await openInvites();
	await user.click( await dialog.findByRole( 'checkbox', { name: 'Helper' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Create link' } ) );
	expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent( 'Couldn’t create invite' );
	await user.click( dialog.getByRole( 'button', { name: 'Create link' } ) );
	expect( await dialog.findByRole( 'textbox', { name: 'Invite link' } ) ).toHaveValue( link );
	expect( calls( 'createInviteChannel' ) ).toEqual( [
		[ 'ssh', 'createInviteChannel', { site: server.id, name: 'Team', agents: 'helper' } ],
	] );
	expect( calls( 'createInvite' ).at( -1 )![ 2 ] ).toEqual( {
		site: server.id,
		channel: '5',
		agents: 'helper',
		email: '',
		role: '',
	} );

	await user.click( dialog.getByRole( 'button', { name: 'Invite someone else' } ) );
	await user.click(
		await dialog.findByRole( 'button', { name: 'Cancel invite: Link anyone can use' } )
	);
	await expect
		.poll( () => dialog.queryByRole( 'region', { name: 'Open invites' } ) )
		.not.toBeInTheDocument();
	expect( calls( 'cancelInvite' )[ 0 ][ 2 ] ).toEqual( { site: server.id, invite: '9' } );
} );

it( 'emails an invite to an existing channel and all bots', async () => {
	const { user, openInvites, calls } = setup( { channels: [ { id: 3, name: 'Kitchen' } ] } );
	const dialog = await openInvites();
	fireEvent.change( await dialog.findByRole( 'textbox', { name: 'Email (optional)' } ), {
		target: { value: 'dana@example.com' },
	} );
	await user.click( dialog.getByRole( 'checkbox', { name: 'All bots' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Send invite' } ) );
	expect( await dialog.findByText( /Invite sent to dana@example.com/ ) ).toBeVisible();
	expect( calls( 'createInviteChannel' ) ).toHaveLength( 0 );
	expect( calls( 'createInvite' )[ 0 ][ 2 ] ).toMatchObject( {
		channel: '3',
		agents: '*',
		email: 'dana@example.com',
		role: '',
	} );
} );

it( 'says what an invite needs before asking the site for it', async () => {
	const { user, openInvites, calls } = setup();
	const dialog = await openInvites();
	const name = await dialog.findByRole( 'textbox', { name: 'New channel name' } );
	await user.clear( name );
	await user.click( dialog.getByRole( 'button', { name: 'Create link' } ) );
	expect( name ).toHaveAccessibleDescription( 'Enter a channel name' );
	expect( name ).toHaveFocus();
	const bots = dialog.getByRole( 'group', { name: 'Bots they can chat with' } );
	expect( bots ).toHaveAccessibleDescription( 'Choose at least one bot' );
	await user.type( name, 'Kitchen' );
	await user.click( dialog.getByRole( 'checkbox', { name: 'Baker' } ) );
	expect( dialog.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	expect( calls( 'createInviteChannel' ) ).toHaveLength( 0 );
} );

it.each( [ 'link', 'failure' ] )(
	'gives the %s of an invite whose dialog was closed',
	async ( result ) => {
		const { user, connector, failures, holdAnswer, openInvites } = setup( {
			channels: [ { id: 3, name: 'Kitchen' } ],
		} );
		const answer = holdAnswer();
		if ( result === 'failure' ) failures.push( new Error( 'Offline' ) );
		const dialog = await openInvites();
		await user.click( await dialog.findByRole( 'checkbox', { name: 'Helper' } ) );
		await user.click( dialog.getByRole( 'button', { name: 'Create link' } ) );
		await user.keyboard( '{Escape}' );
		await expect.poll( () => screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		answer();
		if ( result === 'failure' ) {
			expect( await screen.findByText( 'Couldn’t create invite' ) ).toBeVisible();
			return;
		}
		await user.click( await screen.findByRole( 'button', { name: 'Copy link' } ) );
		expect( connector.copyText ).toHaveBeenCalledWith( link );
		expect( await screen.findByRole( 'button', { name: 'Copied' } ) ).toBeVisible();
	}
);

it( 'offers invites only in multiplayer mode', async () => {
	const { openMenu } = setup( { multiplayer: false } );
	await openMenu();
	expect( await screen.findByRole( 'menuitem', { name: /^Rename/ } ) ).toBeVisible();
	expect( screen.queryByRole( 'menuitem', { name: 'Invite people' } ) ).not.toBeInTheDocument();
} );
