import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

describe( 'the empty workspace', () => {
	it( 'leaves Add site to the welcome, which opens it itself', async () => {
		renderApp( {
			connector: createFakeConnector( { onboardingCompleted: false } ),
			path: '/sites',
		} );
		expect(
			await screen.findByRole( 'dialog', { name: 'Welcome to WordPress Studio' } )
		).toBeVisible();
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
	} );

	it( 'offers Add site, then leaves for a site that appears', async () => {
		const connector = createFakeConnector();
		const { history, user } = renderApp( { connector, path: '/sites' } );
		expect( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
		await user.keyboard( '{Escape}' );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);

		const toggle = screen
			.getAllByRole( 'button', { name: 'Show sidebar' } )
			.find( ( button ) => ! button.closest( '[inert]' ) )!;
		await user.click( toggle );
		expect(
			screen
				.getAllByRole( 'button', { name: 'Hide sidebar' } )
				.find( ( button ) => ! button.closest( '[inert]' ) )
		).toBeVisible();

		await act( async () => {
			await connector.createSite( { name: 'From the terminal', path: '/sites/from-cli' } );
		} );

		expect(
			await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } )
		).toBeVisible();
		expect( history.location.pathname ).not.toBe( '/sites' );
	} );

	it( 'records the Start here screen view and click after Add site is closed', async () => {
		const connector = createFakeConnector();
		const { user } = renderApp( { connector, path: '/sites' } );
		expect( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.NO_SITES_VIEWED
			)
		).toHaveLength( 0 );
		await user.keyboard( '{Escape}' );
		expect( await screen.findByRole( 'button', { name: 'Start here' } ) ).toBeVisible();
		await waitFor( () =>
			expect(
				connector.trackEvent.mock.calls.filter(
					( [ name ] ) => name === TRACKS_EVENTS.NO_SITES_VIEWED
				)
			).toHaveLength( 1 )
		);
		expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED, {
			entry_point: 'auto_open',
			flow_type: 'new',
		} );
		await user.click( screen.getByRole( 'button', { name: 'Start here' } ) );
		await waitFor( () =>
			expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.ADD_SITE_DIALOG_OPENED, {
				entry_point: 'start_here',
			} )
		);
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.NO_SITES_ACTION_CLICKED
			)
		).toEqual( [ [ TRACKS_EVENTS.NO_SITES_ACTION_CLICKED, { action: 'start_here' } ] ] );
	} );

	it( 'records Start here when Settings prevented the automatic offer', async () => {
		const { connector, user } = renderApp( { path: '/sites?settings=general' } );
		await screen.findByRole( 'dialog', { name: 'Settings' } );
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.NO_SITES_VIEWED,
			expect.anything()
		);
		await user.keyboard( '{Escape}' );
		await waitFor( () =>
			expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.NO_SITES_VIEWED, {
				screen: 'start_here',
			} )
		);
	} );
	it( 'records Try again on the no-sites load error', async () => {
		const connector = createFakeConnector(
			{ onboardingCompleted: false },
			{
				getSites: async () => {
					throw new Error( 'offline' );
				},
			}
		);
		const { user } = renderApp( { connector, path: '/sites' } );
		expect( await screen.findByRole( 'button', { name: 'Try again' } ) ).toBeVisible();
		await waitFor( () =>
			expect(
				connector.trackEvent.mock.calls.filter(
					( [ name ] ) => name === TRACKS_EVENTS.NO_SITES_VIEWED
				)
			).toHaveLength( 1 )
		);
		expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.NO_SITES_VIEWED, {
			screen: 'error',
		} );
		await user.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.NO_SITES_ACTION_CLICKED
			)
		).toEqual( [ [ TRACKS_EVENTS.NO_SITES_ACTION_CLICKED, { action: 'try_again' } ] ] );
	} );
} );
