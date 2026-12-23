import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppMessagesForTests } from '@/data/app-messages';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { createTestQueryClient, renderApp } from '@/test/render';
import type { SiteDetails } from '@/data/core';

const mySite = () => makeSite( { id: 'one', name: 'My site', path: '/sites/my-site' } );

async function openBlankSetup( dialog: HTMLElement ) {
	fireEvent.click(
		await within( dialog ).findByRole( 'button', { name: 'Start with Blank site' } )
	);
	await within( dialog ).findByLabelText( 'Site name' );
}

// The index route offers Add site once per app session until a site exists:
// open it once with a site so this test starts from a fresh session.
async function resetAddSiteOffer() {
	const { history, unmount } = renderApp( {
		connector: createFakeConnector( { sites: [ mySite() ] } ),
	} );
	await waitFor( () => expect( history.location.pathname ).not.toBe( '/' ) );
	unmount();
}

beforeEach( () => {
	localStorage.clear();
	resetAppMessagesForTests();
	vi.stubGlobal(
		'fetch',
		vi.fn( async () => Response.json( { blueprints: [] } ) )
	);
} );

afterEach( () => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
} );

describe( 'site creation', () => {
	it( 'opens a deep-linked backup in setup without creating a site and cleans up on cancel', async () => {
		const connector = createFakeConnector( { sites: [ mySite() ] } );
		renderApp( { connector } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () =>
			connector.emit( 'onAddSite', {
				backup: { path: '/tmp/backup/example.com.zip', name: 'example.com.zip' },
			} )
		);
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect( await within( dialog ).findByText( 'example.com.zip' ) ).toBeVisible();
		expect( within( dialog ).getByRole( 'button', { name: 'Add site' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );
	it( 'opens a deep-linked SSH site on the SSH form, filled in', async () => {
		const connector = createFakeConnector( { sites: [ mySite() ] } );
		connector.runSitesAction.mockResolvedValue( [] );
		renderApp( { connector } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () =>
			connector.emit( 'onAddSite', {
				ssh: { host: 'deploy@example.com:2222', path: '/srv/www/example' },
			} )
		);
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect( await within( dialog ).findByRole( 'alert' ) ).toHaveTextContent(
			'A link filled in this form'
		);
		expect( within( dialog ).getByRole( 'combobox', { name: 'Host' } ) ).toHaveTextContent(
			'deploy@example.com:2222'
		);
		expect( within( dialog ).getByRole( 'textbox', { name: 'WordPress folder' } ) ).toHaveValue(
			'/srv/www/example'
		);
		expect( connector.resolveRemoteSite ).not.toHaveBeenCalled();
	} );
	it.each( [ { freshSites: [] }, { freshSites: [ mySite() ] } ] )(
		'waits for fresh sites before offering creation with cached empty data ($freshSites.length fresh sites)',
		async ( { freshSites } ) => {
			await resetAddSiteOffer();
			let resolveSites!: ( sites: SiteDetails[] ) => void;
			const connector = createFakeConnector( { sites: freshSites } );
			connector.getSites.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveSites = resolve;
					} )
			);
			const queryClient = createTestQueryClient();
			queryClient.setQueryData( SITES_QUERY_KEY, [] );
			renderApp( { connector, queryClient } );
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
			await waitFor( () => expect( connector.getSites ).toHaveBeenCalled() );
			await act( async () => resolveSites( freshSites ) );
			if ( freshSites.length ) {
				await screen.findByRole( 'button', { name: 'Site menu' } );
				expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
			} else {
				expect(
					await screen.findByRole( 'dialog', { name: 'Add a WordPress' } )
				).toBeInTheDocument();
			}
		}
	);

	it( 'keeps automatic creation open when creation fails', async () => {
		await resetAddSiteOffer();
		const connector = createFakeConnector();
		connector.createSite.mockRejectedValueOnce( new Error( 'Creation failed' ) );
		renderApp( { connector } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		await openBlankSetup( dialog );
		fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
			target: { value: 'New site' },
		} );
		const submit = within( dialog ).getByRole( 'button', { name: 'Create site' } );
		await waitFor( () => expect( submit ).toBeEnabled() );
		fireEvent.click( submit );
		expect( await screen.findByText( 'Creation failed.' ) ).toBeInTheDocument();
		expect( within( dialog ).getByLabelText( 'Site name' ) ).toHaveValue( 'New site' );
	} );

	it( 'creates a real connector site and selects it after the registry refresh', async () => {
		await resetAddSiteOffer();
		const { connector } = renderApp( { connector: createFakeConnector() } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		await openBlankSetup( dialog );
		fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
			target: { value: 'New site' },
		} );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/New site' )
		);
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Create site' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( { name: 'New site', path: '/sites/New site' } )
		);
		expect( await screen.findByRole( 'button', { name: 'Site menu' } ) ).toBeInTheDocument();
		expect( await screen.findByRole( 'button', { name: 'Actions for New site' } ) ).toBeEnabled();
	} );

	it.each( [ 'sites', 'pinned', 'custom-client' ] )(
		'creates a site from its sidebar group (%s)',
		async ( groupId ) => {
			localStorage.setItem( `studio-ui-sidebar-group-${ groupId }`, 'false' );
			const { connector } = renderApp( {
				connector: createFakeConnector( {
					sites: [ mySite() ],
					preferences: {
						sidebarPins: [ 'site:one' ],
						sidebarSections: [ { id: 'client', name: 'Client A', siteIds: [] } ],
					},
				} ),
			} );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			fireEvent.click(
				screen.getByRole( 'button', {
					name:
						groupId === 'custom-client'
							? 'Add site to Client A'
							: groupId === 'pinned'
							? 'Add pinned site'
							: 'Add site',
				} )
			);
			const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			await openBlankSetup( dialog );
			fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
				target: { value: 'New site' },
			} );
			await waitFor( () =>
				expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute(
					'title',
					'/sites/New site'
				)
			);
			fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Create site' } ) );
			await waitFor( () =>
				expect(
					screen.queryByRole( 'dialog', { name: 'Add a WordPress' } )
				).not.toBeInTheDocument()
			);
			expect( connector.createSite ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'New site', path: '/sites/New site' } )
			);
			const created = `site:${
				connector.state.sites.find( ( item ) => item.name === 'New site' )!.id
			}`;
			await waitFor( () =>
				expect( connector.state.preferences.sidebarPins ).toEqual(
					groupId === 'pinned' ? [ 'site:one', created ] : [ 'site:one' ]
				)
			);
			expect( await screen.findByRole( 'button', { name: 'Site menu' } ) ).toBeInTheDocument();
			await waitFor( () =>
				expect( localStorage.getItem( `studio-ui-sidebar-group-${ groupId }` ) ).toBe( 'true' )
			);
			expect(
				within(
					screen.getByRole( 'group', {
						name:
							groupId === 'custom-client' ? 'Client A' : groupId === 'pinned' ? 'Pinned' : 'Sites',
					} )
				).getByRole( 'button', { name: 'New site' } )
			).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Add pinned site' } ) ).toBeVisible();
		}
	);

	it( 'opens the gallery from the native Add Site menu', async () => {
		const { connector } = renderApp( {
			connector: createFakeConnector( { sites: [ mySite() ] } ),
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () => connector.emit( 'onToggleSidebar' ) );
		expect(
			( await screen.findAllByRole( 'button', { name: 'Show sidebar' } ) )[ 0 ]
		).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'New chat for active site' } )
		).not.toBeInTheDocument();
		act( () => connector.emit( 'onToggleSidebar' ) );
		act( () => connector.emit( 'onAddSite' ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect(
			await within( dialog ).findByRole( 'button', { name: 'Start with Blank site' } )
		).toBeVisible();
	} );

	it( 'opens Add site with a deep-linked Blueprint', async () => {
		const connector = createFakeConnector( { sites: [ mySite() ] } );
		renderApp( { connector } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () =>
			connector.emit( 'onAddSiteWithBlueprint', {
				blueprint: { meta: { title: 'Deep-linked Blueprint', author: 'Studio' } },
				source: 'https://example.com/blueprints/deep-link.json',
			} )
		);
		const dialog = await screen.findByRole( 'dialog' );
		expect( await within( dialog ).findByText( 'deep-link.json' ) ).toBeVisible();
		expect( within( dialog ).getByText( 'Blueprint from example.com' ) ).toBeVisible();
		expect( within( dialog ).getByRole( 'alert' ) ).toHaveTextContent(
			'A link chose this Blueprint'
		);
	} );

	it( 'warns about an inline deep-linked Blueprint, which has no host', async () => {
		const connector = createFakeConnector( { sites: [ mySite() ] } );
		renderApp( { connector } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () =>
			connector.emit( 'onAddSiteWithBlueprint', {
				blueprint: { meta: { title: 'Inline Blueprint', author: 'Studio' } },
			} )
		);
		const dialog = await screen.findByRole( 'dialog' );
		expect( await within( dialog ).findByText( 'Blueprint from a link' ) ).toBeVisible();
		expect( within( dialog ).getByRole( 'alert' ) ).toHaveTextContent(
			'A link chose this Blueprint'
		);
	} );

	it( 'keeps the proposed location when the folder picker is cancelled', async () => {
		const { connector } = renderApp( {
			connector: createFakeConnector( { sites: [ mySite() ] } ),
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () => connector.emit( 'onAddSite' ) );
		const dialog = await screen.findByRole( 'dialog' );
		await openBlankSetup( dialog );
		fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
			target: { value: 'New site' },
		} );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/New site' )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () => expect( connector.selectSiteFolder ).toHaveBeenCalled() );
		await waitFor( () =>
			expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeEnabled()
		);
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/New site' );
	} );

	it( 'does not re-register an existing Studio site', async () => {
		const connector = createFakeConnector( { sites: [ mySite() ] } );
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name: 'My site',
			path: '/sites/my-site',
			isEmpty: false,
			isWordPress: true,
		} );
		renderApp( { connector } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		act( () => connector.emit( 'onAddSite' ) );
		const dialog = await screen.findByRole( 'dialog' );
		await openBlankSetup( dialog );
		fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
			target: { value: 'New site' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/my-site' )
		);
		const addButton = within( dialog ).getByTestId( 'create-site-submit' );
		expect( addButton ).toBeDisabled();
		fireEvent.click( addButton );
		await waitFor( () =>
			expect(
				screen.getByText(
					'Another WordPress Studio site already uses this folder. Choose a different local folder.'
				)
			).toBeVisible()
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );
} );
