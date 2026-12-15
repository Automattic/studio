import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blueprintLibraryResponse } from '@/test/blueprint-library';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const DAY_MS = 24 * 60 * 60 * 1000;

// A host with no local sites: the account's sites, some of them made here and not launched yet.
function liveConnector( sites: object[] = [] ) {
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url ) => blueprintLibraryResponse( url, [ portfolio ] ) )
	);
	return createFakeConnector(
		{ user: TEST_USER },
		{
			capabilities: { localSites: false, localMachine: false, remoteChats: true },
			listAccountSites: async ( provider ) => ( provider === 'wpcom' ? ( sites as never ) : [] ),
		}
	);
}

const portfolio = {
	slug: 'photography-portfolio',
	title: 'Portfolio',
	excerpt: 'A portfolio',
	image: 'https://example.test/portfolio.jpg',
	playground_url: 'https://playground.test/portfolio',
	bundle_url: 'https://example.test/portfolio.zip',
	blueprint: { meta: { categories: [ 'Portfolio', 'Studio' ] }, steps: [] },
};

afterEach( () => vi.unstubAllGlobals() );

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

	it( 'makes a blank site on the account and opens a chat on it', async () => {
		const sites: object[] = [];
		const connector = liveConnector( sites );
		connector.createLiveSite.mockImplementation( async () => {
			sites.push( unlaunched );
			return 'wpcom:7';
		} );
		const { user, history } = renderApp( { connector, path: '/?addSite=create' } );

		// A host without local sites has no files to import.
		expect( await screen.findByRole( 'tab', { name: 'Existing site' } ) ).toBeVisible();
		expect( screen.queryByRole( 'tab', { name: 'Import' } ) ).not.toBeInTheDocument();
		await user.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
		await user.type( await screen.findByLabelText( 'Site name' ), 'Bakery' );
		await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );

		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:7/new' )
		);
		expect( connector.createLiveSite ).toHaveBeenCalledWith( 'Bakery', undefined );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'makes a site from a Blueprint, under the name the Blueprint suggests', async () => {
		const connector = liveConnector();
		connector.createLiveSite.mockResolvedValue( 'wpcom:7' );
		const { user } = renderApp( { connector, path: '/?addSite=create' } );

		await user.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		await user.click( await screen.findByRole( 'button', { name: 'Use Blueprint' } ) );
		expect( await screen.findByLabelText( 'Site name' ) ).toHaveValue( 'Portfolio' );
		await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );

		await waitFor( () =>
			expect( connector.createLiveSite ).toHaveBeenCalledWith(
				'Portfolio',
				expect.objectContaining( {
					librarySlug: 'photography-portfolio',
					bundleUrl: 'https://example.test/portfolio.zip',
				} )
			)
		);
	} );

	it( 'shows why a site could not be made', async () => {
		const connector = liveConnector();
		connector.createLiveSite.mockRejectedValue( new Error( 'You have too many preview sites.' ) );
		const { user } = renderApp( { connector, path: '/?addSite=blank' } );

		await user.type( await screen.findByLabelText( 'Site name' ), 'Bakery' );
		await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			'You have too many preview sites.'
		);
	} );

	it( 'adds one of the account’s sites to the sidebar, to work on it there', async () => {
		const existing = { ...unlaunched, preview: undefined, inSidebar: false };
		const connector = liveConnector( [ existing ] );
		const { user, history } = renderApp( { connector, path: '/?addSite=connect' } );

		const dialog = within( await screen.findByRole( 'dialog' ) );
		await user.click( await dialog.findByText( 'Bakery' ) );
		expect( dialog.queryByRole( 'button', { name: 'Work locally' } ) ).not.toBeInTheDocument();
		await user.click( await dialog.findByRole( 'button', { name: 'Work on live site' } ) );

		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:7/new' )
		);
		expect( connector.addRemoteSite ).toHaveBeenCalledWith(
			'wpcom',
			expect.objectContaining( { id: 7 } )
		);
	} );
} );
