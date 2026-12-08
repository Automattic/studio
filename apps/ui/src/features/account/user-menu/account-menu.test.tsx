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
	return {
		...view,
		changeUser: () => {
			connector.state.user = TEST_USER;
			connector.emit( 'onAuthStateChanged' );
		},
	};
}

const PROMPT = 'Do more with WordPress';

async function openLoginDialog() {
	fireEvent.click( await screen.findByRole( 'button', { name: 'Account' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Log in or create account' } ) );
	const dialog = await screen.findByRole( 'dialog', { name: PROMPT } );
	return within( dialog ).findByRole( 'button', { name: 'Log in' } );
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

	it( 'explains connection before starting authentication and allows dismissal', async () => {
		const { connector } = setup();
		await openLoginDialog();
		expect(
			screen.getByText(
				'Create a free WordPress.com account to build with the agent, share previews, and publish.'
			)
		).toBeVisible();
		expect( connector.authenticate ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Close' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: PROMPT } ) ).not.toBeInTheDocument()
		);
		expect( connector.authenticate ).not.toHaveBeenCalled();
	} );

	it( 'authenticates from Log in, closes the dialog, and restores Log in after logout', async () => {
		const { connector } = setup();
		fireEvent.click( await openLoginDialog() );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: PROMPT } ) ).not.toBeInTheDocument()
		);
		expect( await screen.findByText( 'Logged in to WordPress.com' ) ).toBeVisible();
		expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
			false,
			'settings',
			expect.any( Object )
		);
		fireEvent.click( screen.getByRole( 'button', { name: TEST_USER.displayName } ) );
		const menu = await screen.findByRole( 'menu' );
		expect( within( menu ).getByText( TEST_USER.displayName ) ).toBeVisible();
		expect( within( menu ).getByText( TEST_USER.email ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Log out' } ) );
		await screen.findByRole( 'button', { name: 'Account' } );
		expect( screen.queryByRole( 'dialog', { name: PROMPT } ) ).not.toBeInTheDocument();
		expect( await screen.findByText( 'Logged out of WordPress.com' ) ).toBeVisible();
		expect( connector.logout ).toHaveBeenCalledOnce();
	} );

	it( 'starts signup from Create account and closes after authentication', async () => {
		const { connector } = setup();
		await openLoginDialog();
		fireEvent.click( screen.getByRole( 'button', { name: 'Create account' } ) );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
			true,
			'settings',
			expect.any( Object )
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: PROMPT } ) ).not.toBeInTheDocument()
		);
	} );

	it( 'keeps both authentication paths available during signup and allows retry after failure', async () => {
		const { connector } = setup();
		let reject!: ( error: Error ) => void;
		connector.authenticate.mockImplementationOnce(
			() =>
				new Promise< void >( ( _resolve, rejectPromise ) => {
					reject = rejectPromise;
				} )
		);
		const login = await openLoginDialog();
		const signup = screen.getByRole( 'button', { name: 'Create account' } );
		fireEvent.click( signup );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
		expect( signup ).toBeEnabled();
		expect( signup ).not.toHaveAttribute( 'aria-busy', 'true' );
		expect( login ).toBeEnabled();
		expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
			true,
			'settings',
			expect.any( Object )
		);
		await act( async () => reject( new Error( 'Signup failed' ) ) );
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'Signup failed' );
		expect( signup ).toBeEnabled();
		expect( login ).toBeEnabled();
		fireEvent.click( signup );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
	} );

	it.each( [ 'Create account', 'Log in' ] )(
		'allows retrying %s while authentication is pending',
		async ( label ) => {
			const { connector } = setup();
			connector.authenticate.mockReturnValue( new Promise( () => {} ) );
			await openLoginDialog();
			const button = screen.getByRole( 'button', { name: label } );
			fireEvent.click( button );
			await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
			expect( button ).toBeEnabled();
			expect( button ).not.toHaveAttribute( 'aria-busy', 'true' );
			fireEvent.click( button );
			await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 2 ) );
		}
	);

	it( 'opens the shared settings while logged out', async () => {
		const { history } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Account' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /Settings/ } ) );
		await waitFor( () => expect( history.location.search ).toContain( 'settings=general' ) );
	} );

	it( 'closes the dialog when authentication changes outside the account menu', async () => {
		const { changeUser } = setup();
		await openLoginDialog();
		act( changeUser );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: PROMPT } ) ).not.toBeInTheDocument()
		);
		expect( await screen.findByText( 'Logged in to WordPress.com' ) ).toBeVisible();
	} );

	it( 'keeps the dialog open without confirming a canceled login', async () => {
		const { connector } = setup();
		connector.authenticate.mockResolvedValueOnce();
		const next = await openLoginDialog();
		fireEvent.click( next );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
		await waitFor( () => expect( next ).toBeEnabled() );
		expect( screen.getByRole( 'dialog', { name: PROMPT } ) ).toBeVisible();
		expect( screen.queryByText( 'Logged in to WordPress.com' ) ).not.toBeInTheDocument();
	} );

	it( 'shows login failures in the dialog and permits retry', async () => {
		const { connector } = setup();
		connector.authenticate.mockRejectedValueOnce( new Error( 'Login failed' ) );
		const next = await openLoginDialog();
		fireEvent.click( next );
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'Login failed' );
		expect( screen.queryByText( 'Logged in to WordPress.com' ) ).not.toBeInTheDocument();
		await waitFor( () => expect( next ).toBeEnabled() );
		fireEvent.click( next );
		await screen.findByRole( 'button', { name: TEST_USER.displayName } );
		expect( connector.authenticate ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'clears an old login error when reopening the dialog', async () => {
		const { connector } = setup();
		connector.authenticate.mockRejectedValueOnce( new Error( 'Login failed' ) );
		fireEvent.click( await openLoginDialog() );
		await screen.findByText( 'Login failed' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close' } ) );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await screen.findByRole( 'button', { name: 'Account' } );
		await openLoginDialog();
		expect( screen.queryByText( 'Login failed' ) ).not.toBeInTheDocument();
	} );

	it( 'opens the top-level Models panel from below Usage in the account menu', async () => {
		const { history } = setup( TEST_USER );
		fireEvent.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
		const usage = await screen.findByRole( 'menuitem', { name: /^Usage/ } );
		const connect = screen.getByRole( 'menuitem', { name: 'Manage models' } );
		expect( usage.nextElementSibling ).toBe( connect );
		fireEvent.click( connect );
		await waitFor( () => expect( history.location.search ).toContain( 'settings=providers' ) );
		expect( new URLSearchParams( history.location.search ).has( 'settingsFocus' ) ).toBe( false );
	} );

	it( 'reports a failed logout in a toast', async () => {
		const { connector } = setup( TEST_USER );
		connector.logout.mockRejectedValueOnce( new Error( 'Network down' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: TEST_USER.displayName } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Log out' } ) );
		expect( await screen.findByText( 'Could not log out' ) ).toBeVisible();
		expect( screen.getByText( 'Network down.' ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: TEST_USER.displayName } ) ).toBeVisible();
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
