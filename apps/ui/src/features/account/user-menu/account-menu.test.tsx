import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { UserMenu } from '@/features/account';
import { AppToasts } from '@/features/notifications';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import type { AppUpdateStatus, AuthUser } from '@/data/core';

beforeEach( () => localStorage.clear() );

function setup( user: AuthUser | null = null, updateStatus?: AppUpdateStatus ) {
	const connector = createFakeConnector( { user } );
	if ( updateStatus ) connector.getAppUpdateStatus.mockResolvedValue( updateStatus );
	const view = renderWithProviders(
		<>
			<UserMenu />
			<AppToasts />
		</>,
		{ connector }
	);
	return view;
}

async function openAccountAction() {
	fireEvent.click( await screen.findByRole( 'button', { name: 'Account' } ) );
	return screen.findByRole( 'menuitem', { name: 'Log in or create account' } );
}

describe( 'AccountMenu', () => {
	it.each( [
		[ 8, 0, 0, 'Usage 8% free left' ],
		[ 0, 25, 50, 'Usage 25 credits left' ],
		[ 8, 25, 50, 'Usage 8% free left' ],
		[ 0, 0, 0, 'Usage 0 credits left' ],
		[ 0, 25, undefined, 'Usage 25 credits left' ],
		[ 0, 1, 50, 'Usage 1 credit left' ],
		[ 8, undefined, undefined, 'Usage 8% free left' ],
		[ 0, undefined, undefined, 'Usage' ],
	] as const )(
		'opens Usage for balances %s / %s (top-up %s)',
		async ( allowanceRemaining, purchasedRemaining, purchasedAtTopUp, name ) => {
			const { connector, user, history } = setup( TEST_USER );
			connector.getStudioAssistantQuota.mockResolvedValue( {
				costCap: 100,
				costUsage: 0,
				costResetDate: undefined,
				emailVerified: true,
				hasPaymentMethod: true,
				studioCodeAiHasAccess: true,
				studioCodeAiAccess: undefined,
				allowanceRemaining,
				purchasedRemaining,
				purchasedAtTopUp,
			} );
			await user.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
			await user.click( await screen.findByRole( 'menuitem', { name } ) );
			await waitFor( () => expect( history.location.search ).toContain( 'settings=usage' ) );
		}
	);

	it.each( [
		[ 'idle', 10, true, 'Add credits' ],
		[ 'idle', 0, false, 'Add credits' ],
		[ 'ready', 0, true, 'Restart to update' ],
		[ 'idle', 11, true, null ],
		[ 'idle', 10, false, null ],
	] as const )(
		'chooses one action for update %s and balance %s (payment method %s)',
		async ( state, balance, hasPaymentMethod, action ) => {
			const { connector, user, history } = setup( TEST_USER, {
				state,
				currentVersion: null,
				newVersion: null,
			} );
			connector.getStudioAssistantQuota.mockResolvedValue( {
				costCap: 100,
				costUsage: 100 - balance,
				costResetDate: undefined,
				emailVerified: true,
				hasPaymentMethod,
				studioCodeAiHasAccess: true,
				studioCodeAiAccess: undefined,
				allowanceRemaining: balance,
				purchasedRemaining: 0,
				purchasedAtTopUp: undefined,
			} );
			await user.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
			await screen.findByRole( 'menuitem', {
				name: balance ? `Usage ${ balance }% free left` : 'Usage 0 credits left',
			} );
			const actions = screen.queryAllByRole( 'menuitem', {
				name: /Add credits|Restart to update/,
			} );
			expect( actions ).toHaveLength( action ? 1 : 0 );
			if ( action ) expect( actions[ 0 ] ).toHaveAccessibleName( action );
			if ( action === 'Add credits' ) {
				await user.click( actions[ 0 ] );
				await waitFor( () => expect( history.location.search ).toContain( 'add-credits' ) );
			}
		}
	);

	it.each( [
		[ 'logged out', null, 'Account' ],
		[ 'logged in', TEST_USER, TEST_USER.displayName ],
	] as const )( 'names the account button in a tooltip when %s', async ( _, account, name ) => {
		const { user } = setup( account );
		await user.hover( await screen.findByRole( 'button', { name } ) );
		expect(
			await screen.findByText( name, { selector: '[data-slot=tooltip-content]' } )
		).toBeVisible();
	} );

	it.each( [ 'Docs', 'Keyboard shortcuts', 'Send feedback' ] )(
		'opens %s from Support',
		async ( label ) => {
			const { user, connector, history } = setup( TEST_USER );
			await user.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
			await user.click( await screen.findByRole( 'menuitem', { name: 'Support' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
			if ( label === 'Docs' ) {
				expect( connector.openExternalUrl ).toHaveBeenCalledWith(
					'https://wordpress.studio/docs/'
				);
			} else {
				await waitFor( () =>
					expect( history.location.search ).toContain(
						label === 'Keyboard shortcuts' ? 'settings=keyboard' : 'feedback=true'
					)
				);
			}
		}
	);

	it( 'opens the changelog from the account menu', async () => {
		const { connector, user } = setup();
		await user.click( await screen.findByRole( 'button', { name: 'Account' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Changelog' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://wordpress.studio/changelog/'
		);
	} );

	it.each( [ 'retry', 'background' ] )(
		'clears account errors after %s recovery',
		async ( recovery ) => {
			const { connector, queryClient } = setup( TEST_USER );
			const account = await screen.findByRole( 'button', { name: TEST_USER.displayName } );
			connector.getAuthUser.mockRejectedValue( new Error( 'Failed to fetch' ) );
			await act( () => queryClient.invalidateQueries( { queryKey: [ 'auth-user' ] } ) );
			const notice = await screen.findByRole( 'dialog', { name: 'Couldn’t refresh your account' } );
			expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
			expect( account ).toBeVisible();

			fireEvent.click( within( notice ).getByRole( 'button', { name: 'Retry' } ) );
			await screen.findByText( 'Action failed' );
			expect( within( notice ).getByRole( 'button', { name: 'Retry' } ) ).toBeEnabled();

			connector.getAuthUser.mockResolvedValue( TEST_USER );
			if ( recovery === 'retry' ) {
				fireEvent.click( within( notice ).getByRole( 'button', { name: 'Retry' } ) );
			} else {
				await act( () => queryClient.invalidateQueries( { queryKey: [ 'auth-user' ] } ) );
			}
			await waitFor( () => expect( notice ).not.toBeInTheDocument() );
			expect( account ).toBeVisible();
		}
	);

	it( 'opens the WordPress.com account page directly and restores the action after logout', async () => {
		const { connector } = setup();
		fireEvent.click( await openAccountAction() );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		expect( await screen.findByText( 'Logged in to WordPress.com' ) ).toBeVisible();
		expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
			false,
			'settings',
			expect.objectContaining( { placement: 'account_menu', account_choice: 'browser' } )
		);
		expect(
			screen.queryByRole( 'dialog', { name: 'Do more with WordPress' } )
		).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: TEST_USER.displayName } ) );
		const menu = await screen.findByRole( 'menu' );
		expect( within( menu ).getByText( TEST_USER.displayName ) ).toBeVisible();
		expect( within( menu ).getByText( TEST_USER.email ) ).toBeVisible();
		fireEvent.click( within( menu ).getByRole( 'menuitem', { name: 'Log out' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Log out' } ) );
		expect( await screen.findByText( 'Logged out of WordPress.com' ) ).toBeVisible();
		expect( connector.logout ).toHaveBeenCalledOnce();
		expect( await openAccountAction() ).toBeEnabled();
	} );

	it( 'lets the account action retry a canceled authentication', async () => {
		const { connector } = setup();
		connector.authenticate.mockResolvedValueOnce();
		fireEvent.click( await openAccountAction() );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
		expect( screen.queryByText( 'Logged in to WordPress.com' ) ).not.toBeInTheDocument();
		fireEvent.click( await openAccountAction() );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		expect( connector.authenticate ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'shows a browser launch failure and allows the account action to retry', async () => {
		const { connector } = setup();
		connector.authenticate.mockRejectedValueOnce( new Error( 'Browser failed to open' ) );
		fireEvent.click( await openAccountAction() );
		expect( await screen.findByText( 'Could not open WordPress.com' ) ).toBeVisible();
		expect( screen.queryByText( 'Logged in to WordPress.com' ) ).not.toBeInTheDocument();
		fireEvent.click( await openAccountAction() );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		expect( connector.authenticate ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'opens the shared settings while logged out', async () => {
		const { history } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Account' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /Settings/ } ) );
		await waitFor( () => expect( history.location.search ).toContain( 'settings=general' ) );
	} );

	it( 'reports a failed logout in the confirmation', async () => {
		const { connector } = setup( TEST_USER );
		connector.logout.mockRejectedValueOnce( new Error( 'Network down' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Log out' } ) );
		const dialog = await screen.findByRole( 'alertdialog', { name: 'Log out of WordPress.com?' } );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Log out' } ) );
		expect( await within( dialog ).findByText( 'Network down' ) ).toBeVisible();
		expect( within( dialog ).getByRole( 'button', { name: 'Log out' } ) ).toBeEnabled();
	} );

	it( 'keeps initial account lookup errors out of the footer', async () => {
		const connector = createFakeConnector();
		connector.getAuthUser.mockRejectedValue( new Error( 'Session expired' ) );
		renderWithProviders( <UserMenu />, { connector } );
		await waitFor( () =>
			expect( getVisibleToasts()[ 0 ]?.title ).toBe( 'Couldn’t refresh your account' )
		);
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Session expired' ) ).not.toBeInTheDocument();
	} );
} );
