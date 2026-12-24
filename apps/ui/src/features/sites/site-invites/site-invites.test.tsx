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
	emailOnly = false,
}: { multiplayer?: boolean; channels?: SiteInvites[ 'channels' ]; emailOnly?: boolean } = {} ) {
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
		emailOnly,
		channels,
		invites: [],
	};
	const failures: Error[] = [];
	connector.runSitesAction.mockImplementation( async ( _provider, action, input = {} ) => {
		if ( action === 'invites' ) return structuredClone( site );
		if ( action === 'createChannel' ) {
			const channel = { id: 5, name: input.name };
			site.channels.push( channel );
			return channel;
		}
		if ( action === 'cancelInvite' ) {
			site.invites = site.invites.filter( ( { id } ) => String( id ) !== input.invite );
			return { success: true };
		}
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
		return { invite, url: emailOnly ? '' : link, email_sent: !! input.email };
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
	return { user, failures, openMenu, openInvites, calls };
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
	expect( calls( 'createChannel' ) ).toEqual( [
		[ 'ssh', 'createChannel', { site: server.id, name: 'Team', agents: 'helper' } ],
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
	expect( calls( 'createChannel' ) ).toHaveLength( 0 );
	expect( calls( 'createInvite' )[ 0 ][ 2 ] ).toMatchObject( {
		channel: '3',
		agents: '*',
		email: 'dana@example.com',
		role: '',
	} );
} );

it( 'asks for an email and shows no link on a site without links', async () => {
	const { user, openInvites, calls } = setup( { emailOnly: true } );
	const dialog = await openInvites();
	await user.click( await dialog.findByRole( 'checkbox', { name: 'Helper' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Send invite' } ) );
	const email = dialog.getByRole( 'textbox', { name: 'Email' } );
	expect( email ).toBeInvalid();
	expect( calls( 'createChannel' ) ).toHaveLength( 0 );
	fireEvent.change( email, { target: { value: 'dana@example.com' } } );
	await user.click( dialog.getByRole( 'button', { name: 'Send invite' } ) );
	expect( await dialog.findByText( 'Invite sent to dana@example.com.' ) ).toBeVisible();
	expect( dialog.queryByRole( 'textbox', { name: 'Invite link' } ) ).not.toBeInTheDocument();
} );

it( 'offers invites only in multiplayer mode', async () => {
	const { openMenu } = setup( { multiplayer: false } );
	await openMenu();
	expect( await screen.findByRole( 'menuitem', { name: /^Rename/ } ) ).toBeVisible();
	expect( screen.queryByRole( 'menuitem', { name: 'Invite people' } ) ).not.toBeInTheDocument();
} );
