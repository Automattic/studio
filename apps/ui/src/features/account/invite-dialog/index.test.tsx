import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UserMenu } from '@/features/account';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import type { StudioReferral } from '@/data/core';

const REFERRAL: StudioReferral = {
	inviteUrl: 'https://wordpress.com/studio/invite/abc123/',
	rewardAmount: 50000,
	joined: 2,
	pending: 1,
	rewarded: 1,
	earned: 50000,
};

async function openInvite() {
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{ getStudioReferral: async () => REFERRAL }
	);
	const view = renderWithProviders( <UserMenu />, { connector } );
	await view.user.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
	await view.user.click( await screen.findByRole( 'menuitem', { name: 'Invite a friend' } ) );
	return { ...view, connector };
}

describe( 'InviteDialog', () => {
	it( 'shows the invite link, what it earns, and copies it', async () => {
		const { user, connector } = await openInvite();
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Invite a friend',
		} );

		expect(
			await within( dialog ).findByRole( 'textbox', { name: 'Your invite link' } )
		).toHaveValue( REFERRAL.inviteUrl );
		expect( dialog ).toHaveAccessibleDescription( /Earn 50,000 AI credits when a friend joins/ );
		expect(
			within( dialog )
				.getAllByRole( 'listitem' )
				.map( ( item ) => item.textContent )
		).toEqual( [ '2 friends joined', '1 reward on its way', '50,000 AI credits earned' ] );

		await user.click( within( dialog ).getByRole( 'button', { name: 'Copy link' } ) );
		expect( connector.copyText ).toHaveBeenCalledWith( REFERRAL.inviteUrl );
		await waitFor( () =>
			expect( within( dialog ).getByRole( 'status' ) ).toHaveTextContent( 'Copied' )
		);
	} );

	it( 'focuses the header close control and returns focus to the account menu', async () => {
		const { user } = await openInvite();
		const dialog = screen.getByRole( 'dialog', { name: 'Invite a friend' } );
		const close = within( dialog ).getByRole( 'button', { name: 'Close' } );
		await waitFor( () => expect( close ).toHaveFocus() );

		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( screen.getByRole( 'button', { name: TEST_USER.displayName } ) ).toHaveFocus();
	} );

	it( 'is not offered by a host without invites', async () => {
		const connector = createFakeConnector( { user: TEST_USER }, { getStudioReferral: undefined } );
		const { user } = renderWithProviders( <UserMenu />, { connector } );
		await user.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );

		expect( await screen.findByRole( 'menuitem', { name: 'Log out' } ) ).toBeVisible();
		expect( screen.queryByRole( 'menuitem', { name: 'Invite a friend' } ) ).not.toBeInTheDocument();
	} );
} );
