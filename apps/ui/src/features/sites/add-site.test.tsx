import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blueprintLibraryResponse } from '@/test/blueprint-library';
import { createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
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
			capabilities: { localMachine: false },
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

it( 'deletes only the confirmed WordPress.com preview using its synced hostname', async () => {
	const preview = { ...unlaunched, inSidebar: true };
	const snapshot = {
		atomicSiteId: preview.id,
		url: 'preview.example',
		date: Date.now(),
		localSiteId: '',
	};
	let removed = false;
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { sidebarSiteNames: { 'wpcom:7': 'Draft', 'wpcom:8': 'Other' } },
			sites: [ makeSite( { name: 'Local copy' } ) ],
		},
		{
			removeLiveSite: undefined,
			listAccountSites: async ( provider ) =>
				provider === 'wpcom' && ! removed ? ( [ preview ] as never ) : [],
			removeRemoteSite: async () => {
				removed = true;
			},
			getSnapshots: async () => [
				{ ...snapshot, atomicSiteId: 8, url: 'bakery.example' },
				snapshot,
			],
		}
	);
	const { user } = renderApp( { connector } );
	const open = async () => {
		await user.click( await screen.findByRole( 'button', { name: 'Actions for Draft' } ) );
		const menu = within( await screen.findByRole( 'menu' ) );
		expect( menu.queryByRole( 'menuitem', { name: 'Remove' } ) ).not.toBeInTheDocument();
		await user.click( menu.getByRole( 'menuitem', { name: 'Delete' } ) );
		return within( await screen.findByRole( 'alertdialog', { name: 'Delete Bakery?' } ) );
	};
	await user.click( ( await open() ).getByRole( 'button', { name: 'Cancel' } ) );
	expect( connector.deleteSnapshot ).not.toHaveBeenCalled();
	expect( connector.removeRemoteSite ).not.toHaveBeenCalled();
	expect( connector.state.preferences.sidebarSiteNames?.[ 'wpcom:7' ] ).toBe( 'Draft' );

	const dialog = await open();
	expect( dialog.getByText( 'Bakery' ) ).toBeVisible();
	expect( dialog.getByText( 'bakery.example' ) ).toBeVisible();
	expect( dialog.queryByRole( 'checkbox' ) ).not.toBeInTheDocument();
	connector.getSnapshots.mockResolvedValueOnce( [ { ...snapshot, atomicSiteId: 8 } ] );
	await user.click( dialog.getByRole( 'button', { name: 'Delete site' } ) );
	expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent( 'Couldn’t find this preview' );
	expect( connector.deleteSnapshot ).not.toHaveBeenCalled();
	expect( connector.removeRemoteSite ).not.toHaveBeenCalled();
	expect( connector.state.preferences.sidebarSiteNames?.[ 'wpcom:7' ] ).toBe( 'Draft' );

	await user.click( dialog.getByRole( 'button', { name: 'Delete site' } ) );
	await waitFor( () =>
		expect( connector.deleteSnapshot ).toHaveBeenCalledExactlyOnceWith( snapshot.url )
	);
	expect( connector.removeRemoteSite ).toHaveBeenCalledExactlyOnceWith( 'wpcom', preview.id );
	expect( connector.deleteSite ).not.toHaveBeenCalled();
	await waitFor( () =>
		expect(
			screen.queryByRole( 'button', { name: /^Actions for (Draft|Bakery)$/ } )
		).not.toBeInTheDocument()
	);
	expect( screen.getByRole( 'button', { name: 'Local copy' } ) ).toBeVisible();
	await waitFor( () =>
		expect( connector.state.preferences.sidebarSiteNames ).toEqual( { 'wpcom:8': 'Other' } )
	);
} );

describe( 'Add site without local sites', () => {
	it.each( [
		[ 'preview', unlaunched ],
		[ 'live', { ...unlaunched, preview: undefined } ],
	] as const )(
		'renames a %s site only in the sidebar and restores its name after reload',
		async ( _kind, site ) => {
			const connector = liveConnector( [
				{ ...site, inSidebar: true },
				{ ...site, id: 8, url: 'https://other.example', inSidebar: true },
			] );
			const { user, unmount } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
			const buttons = await screen.findAllByRole( 'button', { name: 'Actions for Bakery' } );
			await user.click( buttons[ 0 ] );
			await user.click( await screen.findByRole( 'menuitem', { name: /^Rename/ } ) );
			const input = await screen.findByRole( 'textbox', { name: 'Site name' } );
			await user.clear( input );
			await user.type( input, '  Bakery draft  ' );
			await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
			await screen.findByRole( 'button', { name: 'Actions for Bakery draft' } );
			expect( screen.getByRole( 'button', { name: 'Actions for Bakery' } ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Site menu for Bakery' } ) ).toBeVisible();
			unmount();
			const next = renderApp( { connector } );
			await next.user.click(
				await screen.findByRole( 'button', { name: 'Actions for Bakery draft' } )
			);
			await next.user.click( await screen.findByRole( 'menuitem', { name: /^Rename/ } ) );
			await next.user.clear( await screen.findByRole( 'textbox', { name: 'Site name' } ) );
			await next.user.click( screen.getByRole( 'button', { name: 'Save' } ) );
			await waitFor( () =>
				expect( screen.getAllByRole( 'button', { name: 'Actions for Bakery' } ) ).toHaveLength( 2 )
			);
		}
	);

	it( 'shows preview expiry and keeps the plan picker out of the site menu', async () => {
		const connector = liveConnector( [ unlaunched ] );
		const { user } = renderApp( { connector } );

		const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		expect( await sites.findByText( /^Expires / ) ).toBeVisible();
		await user.click( await screen.findByRole( 'button', { name: 'Actions for Bakery' } ) );
		const menu = within( await screen.findByRole( 'menu' ) );
		expect( menu.queryByRole( 'menuitem', { name: 'Launch site' } ) ).not.toBeInTheDocument();
		expect( menu.queryByRole( 'menuitem', { name: 'Copy link' } ) ).not.toBeInTheDocument();
		expect(
			menu.queryByRole( 'menuitem', { name: 'Choose a plan and launch' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps preview actions identical across the header, context, and ellipsis menus', async () => {
		const connector = liveConnector( [ { ...unlaunched, inSidebar: true } ] );
		const { user } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
		const header = await screen.findByRole( 'button', { name: 'Site menu for Bakery' } );
		const sidebar = within( screen.getByRole( 'group', { name: 'Sites' } ) );
		const shared = [
			'Open in Browser',
			expect.stringMatching( /^Pin/ ),
			'Move to',
			expect.stringMatching( /^Rename/ ),
			'Delete',
		];
		for ( const source of [ 'header', 'context', 'ellipsis' ] ) {
			if ( source === 'header' ) await user.click( header );
			else if ( source === 'context' ) {
				fireEvent.contextMenu( sidebar.getByRole( 'button', { name: 'Bakery' } ) );
			} else await user.click( sidebar.getByRole( 'button', { name: 'Actions for Bakery' } ) );
			const menu = within( await screen.findByRole( 'menu', { name: 'Bakery' } ) );
			const items = menu.getAllByRole( 'menuitem' );
			expect( items.map( ( item ) => item.textContent ) ).toEqual(
				source === 'header' ? [ 'New chat', ...shared ] : shared
			);
			expect( items.at( -1 ) ).toHaveAccessibleName( 'Delete' );
			expect( menu.queryByRole( 'menuitem', { name: 'Remove' } ) ).not.toBeInTheDocument();
			await user.keyboard( '{Escape}' );
			await waitFor( () => expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument() );
		}
	} );

	it.each( [ 'sidebar', 'header' ] )(
		'copies the preview link and opens the preview, expiration guide and plan picker from the %s',
		async ( source ) => {
			const shareUrl = 'https://bakery.example/?share=preview';
			const connector = liveConnector( [
				{ ...unlaunched, preview: { ...unlaunched.preview, shareUrl } },
			] );
			const { user } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
			if ( source === 'sidebar' ) {
				const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
				await user.hover( await sites.findByRole( 'button', { name: 'Bakery' } ) );
			} else {
				const publish = await screen.findByRole( 'button', { name: 'Publish…' } );
				expect( publish ).toHaveTextContent( /^Publish$/ );
				await user.click( publish );
				const panel = within( await screen.findByRole( 'dialog', { name: 'Preview' } ) );
				expect( panel.queryByRole( 'button', { name: 'Site actions' } ) ).not.toBeInTheDocument();
				expect( panel.queryByRole( 'button', { name: 'Expires' } ) ).not.toBeInTheDocument();
				expect( panel.getByText( 'Your site won’t expire with a plan.' ) ).toBeVisible();
				await user.click( panel.getByRole( 'link', { name: 'Learn more' } ) );
				expect( connector.openExternalUrl ).toHaveBeenCalledExactlyOnceWith(
					'https://wordpress.studio/docs/preview-sites/#preview-expiration'
				);
				connector.openExternalUrl.mockClear();
			}
			const address = await screen.findByRole( 'link', { name: 'Open preview: bakery.example' } );
			await user.click( screen.getByRole( 'button', { name: 'Copy link' } ) );
			expect( connector.copyText ).toHaveBeenCalledExactlyOnceWith( shareUrl );
			expect( connector.openExternalUrl ).not.toHaveBeenCalled();
			await user.click( address );
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( shareUrl );
			await user.click( screen.getByRole( 'link', { name: 'Expires in 10 days' } ) );
			const launch = screen.getByRole( 'button', {
				name: source === 'sidebar' ? 'Choose a plan and launch' : 'Launch on WordPress.com',
			} );
			expect( launch ).toHaveAttribute( 'data-variant', 'accent' );
			if ( source === 'sidebar' ) {
				expect(
					screen.queryByRole( 'combobox', { name: 'Who can view' } )
				).not.toBeInTheDocument();
			}
			await user.click( launch );
			expect( connector.openExternalUrl.mock.calls ).toEqual( [
				[ shareUrl ],
				[ 'https://wordpress.studio/docs/preview-sites/#preview-expiration' ],
				[ unlaunched.preview.launchUrl ],
			] );
		}
	);

	it( 'offers public access through checkout without changing preview visibility', async () => {
		const connector = liveConnector( [ unlaunched ] );
		const { user } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
		await user.click( await screen.findByRole( 'button', { name: 'Publish…' } ) );
		const panel = within( await screen.findByRole( 'dialog', { name: 'Preview' } ) );
		const access = panel.getByRole( 'combobox', { name: 'Who can view' } );
		expect( access ).toHaveAccessibleDescription( 'Anyone with the link' );
		expect(
			panel.queryByRole( 'button', { name: /^(Create preview|Update)/ } )
		).not.toBeInTheDocument();
		await user.click( access );
		await user.click( await screen.findByRole( 'option', { name: 'Everyone' } ) );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		const launch = panel.getByRole( 'button', { name: 'Launch on WordPress.com' } );
		expect( launch.querySelector( 'svg' ) ).toBeNull();
		connector.openExternalUrl.mockRejectedValueOnce( new Error( 'Could not open browser' ) );
		await user.click( launch );
		expect( await panel.findByRole( 'alert' ) ).toHaveTextContent( 'Could not open browser' );
		expect( access ).toHaveAccessibleDescription( 'Everyone' );
		await user.click( launch );
		await waitFor( () => expect( access ).toHaveAccessibleDescription( 'Anyone with the link' ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith( unlaunched.preview.launchUrl );
		expect( connector.setSiteVisibility ).not.toHaveBeenCalled();
		expect( connector.getPublishCheckoutUrl ).not.toHaveBeenCalled();
	} );

	it.each( [ { expired: true, launchUrl: unlaunched.preview.launchUrl }, { expired: false } ] )(
		'shows preview details without offering to publish when launch is unavailable (%o)',
		async ( preview ) => {
			const connector = liveConnector( [ { ...unlaunched, preview } ] );
			const { user } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
			await user.click( await screen.findByRole( 'button', { name: 'Preview' } ) );
			const panel = within( await screen.findByRole( 'dialog', { name: 'Preview' } ) );
			expect( panel.queryByRole( 'combobox', { name: 'Who can view' } ) ).not.toBeInTheDocument();
			expect(
				panel.queryByRole( 'button', { name: 'Launch on WordPress.com' } )
			).not.toBeInTheDocument();
			expect(
				panel.getByText(
					preview.expired ? 'You can still read your chats.' : 'Your site won’t expire with a plan.'
				)
			).toBeVisible();
			expect(
				panel.queryByRole( 'button', { name: 'Choose a plan and launch' } )
			).not.toBeInTheDocument();
		}
	);

	it.each( [
		{ expired: true, launchUrl: unlaunched.preview.launchUrl },
		{ expired: true, launchUrl: undefined },
		{ expired: false, expiresAt: Date.now() - DAY_MS, launchUrl: unlaunched.preview.launchUrl },
	] )(
		'opens the supplied launch link or expiration help from an expired preview (%o)',
		async ( preview ) => {
			const connector = liveConnector( [ { ...unlaunched, preview } ] );
			const { user } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
			const message = await screen.findByText( 'This preview is expired.' );
			const notice = within( message.closest( '[role="alert"]' )! );
			await user.click(
				notice.getByRole( 'button', { name: preview.launchUrl ? 'Launch' : 'Learn more' } )
			);
			expect( connector.openExternalUrl ).toHaveBeenCalledExactlyOnceWith(
				preview.launchUrl ?? 'https://wordpress.studio/docs/preview-sites/#preview-expiration'
			);
		}
	);

	it( 'deletes a site that is not launched', async () => {
		const connector = liveConnector( [ unlaunched ] );
		connector.state.preferences.sidebarSiteNames = { 'wpcom:7': 'Draft' };
		const { user } = renderApp( { connector } );

		await user.click( await screen.findByRole( 'button', { name: 'Actions for Draft' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
		await user.click( await screen.findByRole( 'button', { name: 'Delete site' } ) );
		await waitFor( () => expect( connector.removeLiveSite ).toHaveBeenCalledWith( 'wpcom:7' ) );
		await waitFor( () => expect( connector.state.preferences.sidebarSiteNames ).toEqual( {} ) );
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
		// With one place to work on a site, choosing the site opens it.
		await user.click( await dialog.findByText( 'Bakery' ) );

		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:7/new' )
		);
		expect( connector.addRemoteSite ).toHaveBeenCalledWith(
			'wpcom',
			expect.objectContaining( { id: 7 } )
		);
	} );
} );
