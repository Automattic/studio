import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UserMenu } from '@/features/account';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import type { StudioReferral } from '@/data/core';

const REFERRAL: StudioReferral = {
	inviteUrl: 'https://wordpress.studio/invite/abc123',
	rewardAmount: 50000,
	joined: 2,
	pending: 1,
	rewarded: 1,
	earned: 50000,
};

async function openInvite( referral = REFERRAL ) {
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{ getStudioReferral: async () => referral }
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
		const [ friends, rewards, credits ] = within( dialog ).getAllByRole( 'listitem' );
		expect( within( friends ).getByText( '2' ) ).toBeVisible();
		expect( within( friends ).getByText( 'Friends joined' ) ).toBeVisible();
		expect( within( rewards ).getByText( '1' ) ).toBeVisible();
		expect( within( rewards ).getByText( 'Pending rewards' ) ).toBeVisible();
		expect( within( credits ).getByText( '50,000' ) ).toBeVisible();
		expect( within( credits ).getByText( 'AI credits earned' ) ).toBeVisible();

		await user.click( within( dialog ).getByRole( 'button', { name: 'Copy invite link' } ) );
		expect( connector.copyText ).toHaveBeenNthCalledWith( 1, REFERRAL.inviteUrl );
		await user.click( within( dialog ).getByRole( 'button', { name: 'Copy link' } ) );
		expect( connector.copyText ).toHaveBeenNthCalledWith( 2, REFERRAL.inviteUrl );
		expect( connector.trackEvent.mock.calls ).toEqual( [
			[ 'studio_invite_dialog_opened' ],
			[ 'studio_invite_link_shared', { method: 'copy' } ],
			[ 'studio_invite_link_shared', { method: 'copy' } ],
		] );
		await waitFor( () =>
			expect( within( dialog ).getByRole( 'status' ) ).toHaveTextContent( 'Copied' )
		);
	} );

	it( 'opens a prefilled X post with the personal invite URL', async () => {
		const inviteUrl = `${ REFERRAL.inviteUrl }?source=invite&medium=social#invite`;
		const { user, connector } = await openInvite( { ...REFERRAL, inviteUrl } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Invite a friend' } );

		await user.click( await within( dialog ).findByRole( 'button', { name: 'Share on X' } ) );

		expect(
			within( dialog ).queryByRole( 'button', { name: 'Share on LinkedIn' } )
		).not.toBeInTheDocument();
		expect( connector.openExternalUrl ).toHaveBeenCalledTimes( 1 );
		expect( connector.trackEvent ).toHaveBeenLastCalledWith( 'studio_invite_link_shared', {
			method: 'x',
		} );
		const [ [ xShareUrl ] ] = connector.openExternalUrl.mock.calls;
		const xShare = new URL( xShareUrl );
		expect( xShare.origin + xShare.pathname ).toBe( 'https://x.com/intent/tweet' );
		expect( xShare.searchParams.get( 'url' ) ).toBe( inviteUrl );
		expect( xShare.searchParams.get( 'text' ) ).toBe(
			'Build WordPress sites locally with WordPress Studio.'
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
