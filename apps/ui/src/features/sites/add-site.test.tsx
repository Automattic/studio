import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const DAY_MS = 24 * 60 * 60 * 1000;

// A host with no local sites: the account's sites, some of them made here and not launched yet.
function liveConnector( sites: object[] = [] ) {
	return createFakeConnector(
		{ user: TEST_USER },
		{
			capabilities: { localSites: false, localMachine: false },
			listAccountSites: async ( provider ) => ( provider === 'wpcom' ? ( sites as never ) : [] ),
		}
	);
}

const unlaunched = {
	id: 7,
	name: 'Bakery',
	url: 'https://bakery.example',
	syncSupport: 'syncable',
	preview: {
		expired: false,
		expiresAt: Date.now() + 10.5 * DAY_MS,
		launchUrl: 'https://wordpress.com/launch/7',
	},
};

describe( 'Add site without local sites', () => {
	it( 'lists a site that is not launched with its expiry, to launch', async () => {
		const connector = liveConnector( [ unlaunched ] );
		const { user } = renderApp( { connector } );

		// In the sidebar, and in the open site's header.
		expect( ( await screen.findAllByText( 'Expires in 10 days' ) )[ 0 ] ).toBeVisible();
		await user.click( await screen.findByRole( 'button', { name: 'Actions for Bakery' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Launch site' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://wordpress.com/launch/7' );
	} );

	it( 'deletes a site that is not launched', async () => {
		const connector = liveConnector( [ unlaunched ] );
		const { user } = renderApp( { connector } );

		await user.click( await screen.findByRole( 'button', { name: 'Actions for Bakery' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Delete site' } ) );
		await user.click( await screen.findByRole( 'button', { name: 'Delete site' } ) );
		await waitFor( () => expect( connector.removeLiveSite ).toHaveBeenCalledWith( 'wpcom:7' ) );
	} );

	it( 'makes a site on the account and opens a chat on it', async () => {
		const sites: object[] = [];
		const connector = liveConnector( sites );
		connector.createLiveSite.mockImplementation( async ( _name, onStatus ) => {
			onStatus( 'creating' );
			sites.push( unlaunched );
			return 'wpcom:7';
		} );
		const { user, history } = renderApp( { connector, path: '/?addSite=create' } );

		await user.type( await screen.findByLabelText( 'Site name' ), 'Bakery' );
		await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );

		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:7/new' )
		);
		expect( connector.createLiveSite ).toHaveBeenCalledWith( 'Bakery', expect.any( Function ) );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'shows why a site could not be made', async () => {
		const connector = liveConnector();
		connector.createLiveSite.mockRejectedValue( new Error( 'You have too many preview sites.' ) );
		const { user } = renderApp( { connector, path: '/?addSite=create' } );

		await user.type( await screen.findByLabelText( 'Site name' ), 'Bakery' );
		await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			'You have too many preview sites.'
		);
	} );
} );
