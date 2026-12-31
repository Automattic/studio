import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { ConnectPanel } from './connect-panel';
import type { SyncSite } from '@/data/core';

function site( id: number, overrides: Partial< SyncSite > = {} ): SyncSite {
	return {
		id,
		localSiteId: '',
		name: `Site ${ id }`,
		url: `https://site-${ id }.example.com`,
		isStaging: false,
		isPressable: false,
		syncSupport: 'syncable',
		lastPullTimestamp: null,
		lastPushTimestamp: null,
		...overrides,
	};
}

type TestProps = Pick<
	ComponentProps< typeof ConnectPanel >,
	'onConnect' | 'ssh' | 'sshDraft' | 'sshFromLink' | 'resolved' | 'onResolved'
>;

function TestConnectPanel( props: TestProps ) {
	const [ query, setQuery ] = useState( '' );
	return <ConnectPanel { ...props } query={ query } onQueryChange={ setQuery } />;
}

function setup(
	remoteSites: SyncSite[] = [],
	{ signedIn = true, ...props }: Partial< TestProps > & { signedIn?: boolean } = {}
) {
	const onConnect = vi.fn();
	const connector = createFakeConnector( signedIn ? {} : { user: null }, {
		listAccountSites: async () => remoteSites,
	} );
	const view = renderWithProviders( <TestConnectPanel onConnect={ onConnect } { ...props } />, {
		connector,
	} );
	return { ...view, onConnect };
}

afterEach( () => vi.restoreAllMocks() );

describe( 'ConnectPanel', () => {
	it( 'offers SSH without a WordPress.com account', async () => {
		const onUseSsh = vi.fn();
		const connector = createFakeConnector( { user: null } );
		renderWithProviders(
			<ConnectPanel
				query=""
				onQueryChange={ vi.fn() }
				onUseSsh={ onUseSsh }
				onConnect={ vi.fn() }
			/>,
			{ connector }
		);
		fireEvent.click( await screen.findByRole( 'button', { name: 'Use SSH…' } ) );
		expect( onUseSsh ).toHaveBeenCalledOnce();
		expect( connector.authenticate ).not.toHaveBeenCalled();
	} );

	it( 'opens the WordPress.com account page without leaving the Connect flow', async () => {
		const { connector, onConnect } = setup( [], { signedIn: false } );
		connector.authenticate.mockResolvedValue();
		expect( await screen.findByRole( 'heading', { name: 'Find your sites' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				false,
				'add_site',
				expect.objectContaining( {
					placement: 'add_site_connect',
					intent: 'connect_site',
					account_choice: 'browser',
				} )
			)
		);
		expect( onConnect ).not.toHaveBeenCalled();
	} );

	it( 'lists eligible sites and excludes unavailable sites from search', async () => {
		const pressable = site( 1, {
			name: 'Pressable store',
			isPressable: true,
			environmentType: 'staging',
		} );
		const { onConnect } = setup( [
			pressable,
			site( 2, { name: 'Missing permissions', syncSupport: 'missing-permissions' } ),
			site( 3, {
				name: 'Free site',
				syncSupport: 'needs-upgrade',
				hostingFeatures: false,
				planName: 'Free',
			} ),
			site( 4, { name: 'WordPress.com blog' } ),
		] );
		fireEvent.click( await screen.findByText( 'Pressable store' ) );
		expect( screen.getByRole( 'button', { name: 'Work on staging site' } ) ).toBeVisible();
		expect( screen.getByText( /adds the WordPress Studio plugin/ ) ).toBeVisible();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		expect( onConnect ).toHaveBeenCalledWith( 'wpcom', pressable );
		expect( screen.getByText( 'Pressable' ) ).toBeVisible();
		expect( screen.getByText( 'Staging' ) ).toBeVisible();
		expect( screen.getByText( 'WordPress.com blog' ) ).toBeVisible();
		expect( screen.queryByText( 'Production' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Missing permissions' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Free site' ) ).not.toBeInTheDocument();

		const search = screen.getByRole( 'searchbox', { name: 'Search sites' } );
		fireEvent.change( search, { target: { value: 'Free site' } } );
		expect( screen.getByRole( 'status' ) ).toHaveTextContent( 'No sites match “Free site”.' );
		expect( screen.queryByText( 'Pressable store' ) ).not.toBeInTheDocument();

		fireEvent.change( search, { target: { value: 'Pressable' } } );
		expect( screen.getByText( 'Pressable store' ) ).toBeVisible();
		expect( screen.queryByText( 'Free site' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'WordPress.com blog' ) ).not.toBeInTheDocument();
	} );

	it( 'adds an SSH host from the host menu and picks it', async () => {
		const { connector } = setup( [], { ssh: true } );
		connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
			action === 'hosts' ? [] : { name: 'acme' }
		);
		fireEvent.click( await screen.findByRole( 'combobox', { name: 'Host' } ) );
		const add = await screen.findByRole( 'option', { name: 'Add SSH host…' } );
		fireEvent.pointerDown( add, { pointerType: 'mouse' } );
		fireEvent.click( add );
		const form = await screen.findByRole( 'form', { name: 'Add SSH host' } );
		fireEvent.change( within( form ).getByRole( 'textbox', { name: 'Name' } ), {
			target: { value: 'acme' },
		} );
		fireEvent.change( within( form ).getByRole( 'textbox', { name: 'Server' } ), {
			target: { value: 'deploy@acme.com' },
		} );
		fireEvent.click( within( form ).getByRole( 'button', { name: 'Add SSH host' } ) );
		expect( await screen.findByRole( 'combobox', { name: 'Host' } ) ).toHaveTextContent( 'acme' );
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'ssh', 'addHost', {
			name: 'acme',
			server: 'deploy@acme.com',
		} );
	} );

	it( 'connects one site of a network by itself', async () => {
		const input = { host: 'acme', path: '/srv/www' };
		const network = {
			id: 'acme:/srv/www',
			name: 'Acme',
			url: 'https://acme.com',
			contentDir: '/srv/www/wp-content',
			multisite: true as const,
			networkSites: [ { name: 'Acme News', address: 'news.acme.com' } ],
		};
		const news = { ...network, id: 'acme:/srv/www?site=news.acme.com', name: 'Acme News' };
		const onResolved = vi.fn();
		const { connector } = setup( [], {
			ssh: true,
			onResolved,
			sshDraft: input,
			resolved: network,
		} );
		connector.resolveRemoteSite.mockResolvedValue( news );
		fireEvent.click( await screen.findByRole( 'combobox', { name: 'What to connect' } ) );
		const option = await screen.findByRole( 'option', { name: /Acme News/ } );
		fireEvent.pointerDown( option, { pointerType: 'mouse' } );
		fireEvent.click( option );
		const picked = { ...input, site: 'news.acme.com' };
		await waitFor( () => expect( onResolved ).toHaveBeenCalledWith( news, picked ) );
		expect( connector.resolveRemoteSite ).toHaveBeenCalledWith( 'ssh', picked );
	} );

	describe( 'filled in by a link', () => {
		const sshDraft = { host: 'Deploy@Example.com:2222', path: '/srv/www/example', wpUser: 'admin' };

		it( 'selects the config host that connects to the same address', async () => {
			const { connector } = setup( [], { ssh: true, sshDraft, sshFromLink: true } );
			connector.runSitesAction.mockResolvedValue( [
				{ name: 'other', description: 'deploy@example.com' },
				{ name: 'acme', description: 'deploy@example.com:2222' },
			] );
			expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
				'A link filled in this form'
			);
			await waitFor( () =>
				expect( screen.getByRole( 'combobox', { name: 'Host' } ) ).toHaveTextContent( 'acme' )
			);
			fireEvent.click( screen.getByRole( 'button', { name: 'Find site' } ) );
			await waitFor( () =>
				expect( connector.resolveRemoteSite ).toHaveBeenCalledWith( 'ssh', {
					...sshDraft,
					host: 'acme',
				} )
			);
		} );

		it( 'offers the address itself when no config host connects to it', async () => {
			const { connector } = setup( [], { ssh: true, sshDraft, sshFromLink: true } );
			connector.runSitesAction.mockResolvedValue( [
				{ name: 'acme', description: 'root@example.com:2222' },
			] );
			fireEvent.click( await screen.findByRole( 'combobox', { name: 'Host' } ) );
			expect(
				await screen.findByRole( 'option', { name: /Deploy@Example.com:2222/ } )
			).toHaveTextContent( 'Not in your SSH config' );
			expect( screen.getByRole( 'option', { name: /acme/ } ) ).toBeVisible();
			fireEvent.keyDown( document.activeElement!, { key: 'Escape' } );
			fireEvent.click( screen.getByRole( 'button', { name: 'Find site' } ) );
			await waitFor( () =>
				expect( connector.resolveRemoteSite ).toHaveBeenCalledWith( 'ssh', sshDraft )
			);
		} );
	} );

	it( 'shows an offline state instead of fetching remote sites', async () => {
		vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		const { connector } = setup( [ site( 1 ) ] );
		expect( await screen.findByRole( 'status' ) ).toHaveTextContent( "You're offline" );
		expect( connector.listAccountSites ).not.toHaveBeenCalled();
	} );

	it( 'shows loading, then the empty account state', async () => {
		let resolve!: ( sites: SyncSite[] ) => void;
		const { connector } = setup();
		connector.listAccountSites.mockReturnValue( new Promise( ( done ) => ( resolve = done ) ) );
		expect( await screen.findByRole( 'status', { name: 'Loading your sites…' } ) ).toBeVisible();
		await act( async () => resolve( [] ) );
		expect( await screen.findByRole( 'heading', { name: 'No sites found' } ) ).toBeVisible();
	} );

	it( 'keeps a placeholder without fetching a screenshot when visibility is unknown', async () => {
		const only = site( 1, { name: 'Only site' } );
		const { container, onConnect } = setup( [ only ] );
		fireEvent.click( await screen.findByText( 'Only site' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		expect( onConnect ).toHaveBeenCalledWith( 'wpcom', only );
		expect( screen.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		expect( container.querySelector( 'img' ) ).not.toBeInTheDocument();
	} );

	it( 'only requests public previews and keeps the same frame if a preview fails', async () => {
		const { container } = setup( [
			site( 1, { visibility: 'public' } ),
			site( 2, { visibility: 'private' } ),
			site( 3, { visibility: 'coming-soon' } ),
			site( 4, { isPressable: true } ),
		] );
		const row = await screen.findByRole( 'button', { name: /Site 1 site-1.example.com/ } );
		const frame = row.querySelector< HTMLElement >( '[data-slot="preview-frame"]' );
		const preview = row.querySelector( 'img' )!;
		expect( container.querySelectorAll( 'img' ) ).toHaveLength( 1 );
		expect( container.querySelectorAll( '[data-slot="preview-frame"]' ) ).toHaveLength( 4 );
		expect( preview ).toHaveAttribute( 'loading', 'lazy' );
		expect( preview.src ).toContain( encodeURIComponent( 'https://site-1.example.com' ) );
		fireEvent.error( preview );
		expect( row ).toContainElement( frame );
		expect( frame ).toBeEmptyDOMElement();
		expect( row.querySelector( 'img' ) ).not.toBeInTheDocument();
	} );

	it( 'shows an empty state when the account has no eligible sites', async () => {
		setup( [
			site( 1, { syncSupport: 'needs-upgrade', hostingFeatures: false } ),
			site( 2, { syncSupport: 'missing-permissions' } ),
		] );
		expect(
			await screen.findByRole( 'heading', { name: 'No sites available to connect' } )
		).toBeVisible();
		expect( screen.queryByText( 'Site 1' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Site 2' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
	} );

	it( 'retries the remote site list after an error', async () => {
		const { connector } = setup( [ site( 1, { name: 'Recovered site' } ) ] );
		connector.listAccountSites.mockRejectedValueOnce( new Error( 'network failed' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Retry' } ) );
		expect( await screen.findByText( 'Recovered site' ) ).toBeVisible();
	} );

	it( 'refreshes the list from a button with a visible label', async () => {
		const { connector } = setup( [ site( 1 ), site( 2 ) ] );
		const refresh = await screen.findByRole( 'button', { name: 'Refresh' } );
		expect( within( refresh ).getByText( 'Refresh' ) ).toBeVisible();
		fireEvent.click( refresh );
		await waitFor( () => expect( connector.listAccountSites ).toHaveBeenCalledTimes( 2 ) );
	} );
} );
