import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { Connector } from '@/data/core';

async function firstLaunch( { signedIn = false, overrides = {} as Partial< Connector > } = {} ) {
	const view = renderApp( {
		connector: createFakeConnector(
			{ user: signedIn ? TEST_USER : null, onboardingCompleted: false },
			overrides
		),
	} );
	await screen.findByRole( 'dialog', { name: 'Welcome to WordPress Studio' } );
	await waitFor( () => expect( screen.getByRole( 'checkbox' ) ).toBeEnabled() );
	return view;
}

afterEach( () => vi.restoreAllMocks() );

describe( 'Welcome dialog', () => {
	it( 'preserves a linked setup when dismissing the welcome dialog', async () => {
		const connector = createFakeConnector( { user: null, onboardingCompleted: false } );
		renderApp( { connector, path: '/sites?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Welcome to WordPress Studio' } );
		act( () => connector.emit( 'onAddSite', { name: 'Lather', prompt: 'Use this theme' } ) );
		await screen.findByDisplayValue( 'Use this theme' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Not now' } ) );
		await waitFor( () =>
			expect(
				screen.queryByRole( 'dialog', { name: 'Welcome to WordPress Studio' } )
			).not.toBeInTheDocument()
		);
		expect( await screen.findByRole( 'textbox', { name: 'Instructions' } ) ).toHaveValue(
			'Use this theme'
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'disables the account action while saving usage preferences', async () => {
		const { connector } = await firstLaunch( {
			overrides: { setUserPreferences: () => new Promise( () => {} ) },
		} );
		const button = screen.getByRole( 'button', { name: 'Log in or create account' } );
		await waitFor( () => expect( button ).toBeEnabled() );
		fireEvent.click( screen.getByRole( 'checkbox' ) );
		await waitFor( () => expect( connector.setUserPreferences ).toHaveBeenCalled() );
		expect( button ).toBeDisabled();
		expect( button ).not.toHaveAttribute( 'aria-busy', 'true' );
	} );

	it( 'shows the terms above the account action', async () => {
		await firstLaunch();
		const terms = screen.getByText( /By continuing with WordPress.com, you agree to our/ );
		const continueButton = screen.getByRole( 'button', { name: 'Log in or create account' } );
		expect( terms ).toBeVisible();
		expect(
			terms.compareDocumentPosition( continueButton ) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	} );

	it.each( [ 'Close', 'Not now' ] )(
		'continues without authentication using %s',
		async ( dismissLabel ) => {
			const { connector, history } = await firstLaunch();
			expect(
				screen.getByRole( 'checkbox', {
					name: "Share usage statistics. When you're logged in to WordPress.com, stats are linked to your account.",
				} )
			).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: dismissLabel } ) );
			await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			expect( connector.authenticate ).not.toHaveBeenCalled();
			expect( connector.setOnboardingCompleted ).toHaveBeenCalledExactlyOnceWith(
				true,
				expect.any( Object )
			);
			expect( connector.updateTourProgress ).not.toHaveBeenCalled();
			expect( history.location.search ).toContain( 'addSite=create' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
			expect( await screen.findByRole( 'button', { name: 'Start here' } ) ).toBeVisible();
		}
	);

	it( 'opens WordPress.com directly and completes after confirmed authentication', async () => {
		const { connector } = await firstLaunch();
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
			true,
			'onboarding',
			expect.objectContaining( { account_choice: 'browser' } )
		);
		expect( connector.setOnboardingCompleted ).toHaveBeenCalledExactlyOnceWith(
			true,
			expect.any( Object )
		);
	} );
	it( 'completes onboarding on Escape', async () => {
		const { connector } = await firstLaunch();
		fireEvent.keyDown( screen.getByRole( 'dialog', { name: 'Welcome to WordPress Studio' } ), {
			key: 'Escape',
		} );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect( connector.setOnboardingCompleted ).toHaveBeenCalledExactlyOnceWith(
			true,
			expect.any( Object )
		);
	} );

	it( 'stays on the welcome screen when OAuth closes without an account', async () => {
		const { connector } = await firstLaunch( { overrides: { authenticate: async () => {} } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Log in or create account' } ) ).toBeEnabled()
		);
		expect( screen.getByRole( 'dialog', { name: 'Welcome to WordPress Studio' } ) ).toBeVisible();
		expect( connector.setOnboardingCompleted ).not.toHaveBeenCalled();
	} );

	it( 'shows an authentication error and allows retry', async () => {
		const { connector } = await firstLaunch();
		connector.authenticate.mockRejectedValueOnce( new Error( 'Login window closed' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		expect( await screen.findByText( 'Login window closed' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
	} );

	it( 'continues without OAuth when already signed in', async () => {
		const { connector } = await firstLaunch( { signedIn: true } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect( connector.authenticate ).not.toHaveBeenCalled();
	} );

	it( 'allows Not now while offline', async () => {
		vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		await firstLaunch();
		expect( screen.getByRole( 'button', { name: 'Log in or create account' } ) ).toBeDisabled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Not now' } ) );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
	} );

	it( 'can save setup again after a persistence failure', async () => {
		const { connector } = await firstLaunch();
		connector.setOnboardingCompleted.mockRejectedValueOnce( new Error( 'Disk unavailable' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close' } ) );
		expect(
			await screen.findByText( 'Setup could not be saved. Please try again.' )
		).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Close' } ) );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
	} );

	it( 'does not interrupt Add site if authentication finishes after closing', async () => {
		let resolveLogin = () => {};
		const { connector } = await firstLaunch( {
			overrides: {
				authenticate: () =>
					new Promise< void >( ( resolve ) => {
						resolveLogin = resolve;
					} ),
			},
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close' } ) );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		await act( async () => {
			connector.state.user = TEST_USER;
			resolveLogin();
		} );
		expect( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
		expect( connector.setOnboardingCompleted ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'stays closed when Settings opened over it closes', async () => {
		const { history } = await firstLaunch();
		await act( () => history.push( '/sites?settings=general' ) );
		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close', hidden: true } ) );
		fireEvent.click( within( settings ).getByRole( 'button', { name: 'Close settings' } ) );
		fireEvent.click(
			within( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByRole(
				'button',
				{
					name: 'Close Add a WordPress',
				}
			)
		);
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await act( () => history.back() );
		expect(
			screen.queryByRole( 'dialog', { name: 'Welcome to WordPress Studio' } )
		).not.toBeInTheDocument();
	} );
} );
