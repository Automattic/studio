import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UserMenu } from '@/features/account';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import type { AuthUser, StudioReferral } from '@/data/core';
import type { ConnectorOverrides } from '@/test/in-memory-connector';

const REFERRAL: StudioReferral = {
	inviteUrl: 'https://wordpress.com/studio/invite/abc123/',
	rewardAmount: 50000,
	maxRewards: 20,
	joined: 2,
	pending: 1,
	rewarded: 1,
	earned: 50000,
};

async function openInvite( user: AuthUser | null, overrides: ConnectorOverrides = {} ) {
	const connector = createFakeConnector(
		{ user },
		{ getStudioReferral: async () => REFERRAL, ...overrides }
	);
	const view = renderWithProviders( <UserMenu />, { connector } );
	await view.user.click(
		await screen.findByRole( 'button', { name: user ? user.displayName : 'Account' } )
	);
	await view.user.click( await screen.findByRole( 'menuitem', { name: 'Invite a friend' } ) );
	return { ...view, connector };
}

describe( 'InviteDialog', () => {
	it( 'shows the invite link, what it earns, and copies it', async () => {
		const { user, connector } = await openInvite( TEST_USER );
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Share WordPress Studio with a friend',
		} );

		expect(
			await within( dialog ).findByRole( 'textbox', { name: 'Your invite link' } )
		).toHaveValue( REFERRAL.inviteUrl );
		expect( dialog ).toHaveTextContent( 'Get 50,000 AI credits for each friend' );
		expect( dialog ).toHaveTextContent(
			'2 friends joined · 1 reward on its way · 50,000 AI credits earned'
		);

		await user.click( within( dialog ).getByRole( 'button', { name: 'Copy link' } ) );
		expect( connector.copyText ).toHaveBeenCalledWith( REFERRAL.inviteUrl );
		expect( await within( dialog ).findByRole( 'button', { name: 'Copied' } ) ).toBeVisible();
	} );

	it( 'offers a retry when the link cannot be loaded', async () => {
		let fail = true;
		const { user } = await openInvite( TEST_USER, {
			getStudioReferral: async () => {
				if ( fail ) throw new Error( 'offline' );
				return REFERRAL;
			},
		} );

		await user.click( await screen.findByRole( 'button', { name: 'Try again' } ) );
		fail = false;
		await user.click( await screen.findByRole( 'button', { name: 'Try again' } ) );

		expect( await screen.findByRole( 'textbox', { name: 'Your invite link' } ) ).toHaveValue(
			REFERRAL.inviteUrl
		);
	} );

	it( 'asks a signed-out user to log in, then shows their link', async () => {
		const { connector } = await openInvite( null );
		expect(
			await screen.findByRole( 'dialog', { name: 'Share WordPress Studio with a friend' } )
		).toHaveTextContent( 'Log in to WordPress.com to get your invite link' );

		connector.state.user = TEST_USER;
		connector.emit( 'onAuthStateChanged' );

		await waitFor( () =>
			expect( screen.getByRole( 'textbox', { name: 'Your invite link' } ) ).toHaveValue(
				REFERRAL.inviteUrl
			)
		);
	} );

	it( 'is not offered by a host without invites', async () => {
		const connector = createFakeConnector( { user: TEST_USER }, { getStudioReferral: undefined } );
		const { user } = renderWithProviders( <UserMenu />, { connector } );
		await user.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );

		expect( await screen.findByRole( 'menuitem', { name: 'Log out' } ) ).toBeVisible();
		expect( screen.queryByRole( 'menuitem', { name: 'Invite a friend' } ) ).not.toBeInTheDocument();
	} );
} );
