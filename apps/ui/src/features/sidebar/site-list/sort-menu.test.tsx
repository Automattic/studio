import { fireEvent, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { resetLocaleData, setLocaleData } from '@wordpress/i18n';
import { isAppleOS } from '@wordpress/keycodes';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import { createFakeConnector, makeSite, makeSession, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

beforeEach( () => localStorage.clear() );
afterEach( () => {
	resetLocaleData();
	act( () => setCommandPaletteOpen( false ) );
} );

const sites = [
	makeSite( { id: 'a', name: 'Alpha', running: false } ),
	makeSite( { id: 'b', name: 'Beta', running: true } ),
];
const extraSites = ( prefix: string, count: number ) =>
	Array.from( { length: count }, ( _, index ) =>
		makeSite( { id: prefix + index, name: prefix + index } )
	);
const sessions = [ 'old', 'new' ].map( ( id, index ) => ( {
	summary: makeSession( {
		id,
		title: id === 'old' ? 'Older chat' : 'Newer chat',
		ownerSiteId: 'a',
		updatedAt: `2026-01-0${ index + 1 }T00:00:00Z`,
	} ),
	entries: [],
} ) );

it( 'defaults Pinned to Type, restores manual order, and keeps the menu choices ordered', async () => {
	const connector = createFakeConnector( {
		sites,
		sessions,
		preferences: { sidebarPins: [ 'chat:old', 'site:b' ] },
	} );
	renderApp( { connector, path: '/sites/a' } );
	const group = within( await screen.findByRole( 'group', { name: 'Pinned' } ) );
	const labels = () =>
		group
			.getAllByRole( 'button' )
			.filter( ( button ) => [ 'Beta', 'Older chat' ].includes( button.textContent ?? '' ) )
			.map( ( button ) => button.textContent );
	await waitFor( () => expect( labels() ).toEqual( [ 'Beta', 'Older chat' ] ) );
	fireEvent.click( group.getByRole( 'button', { name: 'Options for Pinned' } ) );
	const menu = within( await screen.findByRole( 'menu', { name: 'Options for Pinned' } ) );
	expect( menu.getByRole( 'menuitem', { name: 'New section' } ) ).toBeInTheDocument();
	expect( screen.queryByRole( 'menuitemradio' ) ).not.toBeInTheDocument();
	fireEvent.click( menu.getByRole( 'menuitem', { name: 'Sort pinned by' } ) );
	expect( await screen.findByRole( 'menuitemradio', { name: 'Type' } ) ).toBeChecked();
	expect( screen.getAllByRole( 'menuitemradio' ).map( ( item ) => item.textContent ) ).toEqual( [
		'Type',
		'Manual order',
	] );
	fireEvent.click( screen.getByRole( 'menuitemradio', { name: 'Manual order' } ) );
	await waitFor( () => expect( labels() ).toEqual( [ 'Older chat', 'Beta' ] ) );
	expect( connector.state.preferences.sidebarPinnedSort ).toBe( 'manual' );
	expect( connector.state.preferences.sidebarPins ).toEqual( [ 'chat:old', 'site:b' ] );
} );

it( 'sorts sites by confirmed running status and restores manual order through the submenu', async () => {
	const connector = createFakeConnector( { sites } );
	const { queryClient } = renderApp( { connector, path: '/sites/a' } );
	const group = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	const labels = () =>
		group
			.getAllByRole( 'button' )
			.filter( ( button ) => [ 'Alpha', 'Beta' ].includes( button.textContent ?? '' ) )
			.map( ( button ) => button.textContent );
	fireEvent.click( group.getByRole( 'button', { name: 'Site list options' } ) );
	fireEvent.click( screen.getByRole( 'menuitem', { name: 'Sort sites by' } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Status' } ) );
	await waitFor( () => expect( labels() ).toEqual( [ 'Beta', 'Alpha' ] ) );
	await act( async () => {
		queryClient.setQueryData(
			[ 'sites' ],
			sites.map( ( site ) => ( { ...site, running: ! site.running } ) )
		);
	} );
	await waitFor( () => expect( labels() ).toEqual( [ 'Alpha', 'Beta' ] ) );
	fireEvent.click( group.getByRole( 'button', { name: 'Site list options' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Sort sites by' } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Manual order' } ) );
	await waitFor( () => expect( connector.state.preferences.sidebarSiteSort ).toBe( 'manual' ) );
} );

it( 'changes nested chat sorting while preserving saved chat order and Recent', async () => {
	const connector = createFakeConnector( {
		sites,
		sessions,
		preferences: { sidebarChatOrder: { a: [ 'old', 'new' ] } },
	} );
	renderApp( { connector, path: '/sites/a' } );
	const chats = within( await screen.findByRole( 'group', { name: 'Alpha chats' } ) );
	const labels = () =>
		chats
			.getAllByRole( 'button', { name: /^(Older|Newer) chat$/ } )
			.map( ( button ) => button.textContent );
	await waitFor( () => expect( labels() ).toEqual( [ 'Older chat', 'Newer chat' ] ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Site list options' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Sort chats by' } ) );
	expect( await screen.findByRole( 'menuitemradio', { name: 'Manual order' } ) ).toBeChecked();
	fireEvent.click( screen.getByRole( 'menuitemradio', { name: 'Last updated' } ) );
	await waitFor( () => expect( labels() ).toEqual( [ 'Newer chat', 'Older chat' ] ) );
	expect( connector.state.preferences.sidebarChatOrder ).toEqual( { a: [ 'old', 'new' ] } );
	expect(
		within( screen.getByRole( 'group', { name: 'Recent' } ) )
			.getAllByRole( 'button', { name: /^(Older|Newer) chat$/ } )
			.map( ( button ) => button.textContent )
	).toEqual( [ 'Newer chat', 'Older chat' ] );
} );

it( 'hides search in a section with fewer than five sites', async () => {
	const connector = createFakeConnector( {
		sites: [ ...sites, ...extraSites( 'Local', 3 ) ],
		preferences: { sidebarSections: [ { id: 'clients', name: 'Clients', siteIds: [ 'a' ] } ] },
	} );
	renderApp( { connector, path: '/sites/a' } );
	await screen.findByRole( 'button', { name: 'Local2' } );
	expect( screen.queryAllByRole( 'button', { name: /^Search sites/ } ) ).toHaveLength( 0 );
} );

it( 'sorts each section independently and scopes search to its members', async () => {
	const clientsExtra = extraSites( 'Client', 3 );
	const connector = createFakeConnector( {
		sites: [
			...sites,
			...clientsExtra,
			...extraSites( 'Main', 3 ),
			makeSite( { id: 'c', name: 'Acorn', running: false } ),
			makeSite( { id: 'd', name: 'Birch', running: true } ),
		],
		sessions,
		preferences: {
			sidebarSiteSort: 'status',
			sidebarChatSort: 'updated',
			sidebarChatOrder: { a: [ 'old', 'new' ] },
			sidebarSections: [
				{
					id: 'clients',
					name: 'Clients',
					siteIds: [ 'a', 'b', ...clientsExtra.map( ( site ) => site.id ) ],
				},
			],
		},
	} );
	renderApp( { connector, path: '/sites/a' } );
	const main = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	const clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
	const options = clients.getByRole( 'button', { name: 'Options for Clients' } );
	const labels = ( group: ReturnType< typeof within >, names: RegExp ) =>
		group
			.getAllByRole( 'button', { name: names } )
			.map( ( button: HTMLElement ) => button.textContent );
	expect( labels( clients, /^(Alpha|Beta)$/ ) ).toEqual( [ 'Beta', 'Alpha' ] );
	fireEvent.click( options );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Sort sites by' } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Name' } ) );
	await waitFor( () =>
		expect( labels( clients, /^(Alpha|Beta)$/ ) ).toEqual( [ 'Alpha', 'Beta' ] )
	);
	expect( labels( main, /^(Acorn|Birch)$/ ) ).toEqual( [ 'Birch', 'Acorn' ] );

	const chats = within( await clients.findByRole( 'group', { name: 'Alpha chats' } ) );
	expect( labels( chats, /^(Older|Newer) chat$/ ) ).toEqual( [ 'Newer chat', 'Older chat' ] );
	fireEvent.click( options );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Sort chats by' } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Manual order' } ) );
	await waitFor( () =>
		expect( labels( chats, /^(Older|Newer) chat$/ ) ).toEqual( [ 'Older chat', 'Newer chat' ] )
	);
	expect( connector.state.preferences.sidebarChatSort ).toBe( 'updated' );

	fireEvent.click( clients.getByRole( 'button', { name: 'Search sites in Clients' } ) );
	const search = await screen.findByRole( 'combobox', { name: 'Search sites in Clients' } );
	expect( await screen.findByRole( 'option', { name: 'Alpha' } ) ).toBeVisible();
	expect( screen.queryByRole( 'option', { name: 'Birch' } ) ).not.toBeInTheDocument();
	fireEvent.keyDown( search, { key: 'Escape' } );
	await waitFor( () => expect( search ).not.toBeInTheDocument() );
	fireEvent.click( main.getByRole( 'button', { name: 'Search sites' } ) );
	expect( await screen.findByRole( 'option', { name: 'Birch' } ) ).toBeVisible();
} );

it( 'keeps shared sorting on servers without section sorting', async () => {
	const connector = createFakeConnector( {
		sites,
		preferences: {
			sidebarSiteSort: 'status',
			sidebarSections: [
				{ id: 'clients', name: 'Clients', siteIds: [ 'a', 'b' ], siteSort: 'name' },
			],
		},
	} );
	connector.capabilities.sidebarSectionSort = false;
	renderApp( { connector, path: '/sites/a' } );
	const clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
	expect(
		clients
			.getAllByRole( 'button', { name: /^(Alpha|Beta)$/ } )
			.map( ( button ) => button.textContent )
	).toEqual( [ 'Beta', 'Alpha' ] );
	fireEvent.click( clients.getByRole( 'button', { name: 'Options for Clients' } ) );
	expect( await screen.findByRole( 'menuitem', { name: 'Filter by' } ) ).toBeVisible();
	expect( screen.queryByRole( 'menuitem', { name: 'Sort sites by' } ) ).not.toBeInTheDocument();
} );

it.each( [
	[ 'ltr', 'ArrowRight' ],
	[ 'rtl', 'ArrowLeft' ],
] )(
	'opens submenus outward in %s and restores trigger focus after Escape',
	async ( direction, key ) => {
		setLocaleData( { 'text direction\u0004ltr': [ direction ] } );
		const user = userEvent.setup();
		renderApp( { connector: createFakeConnector( { sites } ), path: '/sites/a' } );
		const trigger = await screen.findByRole( 'button', { name: 'Site list options' } );
		act( () => trigger.focus() );
		await user.keyboard( '{Enter}' );
		await waitFor( () =>
			expect( screen.getByRole( 'menuitem', { name: 'Sort sites by' } ) ).toHaveFocus()
		);
		await user.keyboard( `{${ key }}` );
		expect( await screen.findByRole( 'menuitemradio', { name: 'Status' } ) ).toBeVisible();
		await user.keyboard( '{Escape}{Escape}' );
		await waitFor( () => expect( trigger ).toHaveFocus() );
	}
);

it( 'sorts live sites by their displayed names, including fallback domains', async () => {
	const connector = createFakeConnector(
		{ sites, user: TEST_USER, preferences: { sidebarSiteSort: 'name' } },
		{
			listAccountSites: async ( provider ) => {
				if ( provider !== 'wpcom' ) return [];
				return [
					{ name: '', url: 'https://r.example' },
					{ name: 'Assembler', url: 'https://assembler.example' },
					{ name: '  beta 10', url: 'https://beta10.example' },
					{ name: 'Beta 2', url: 'https://beta2.example' },
				].map( ( site, index ) => ( {
					...site,
					id: index + 1,
					localSiteId: '',
					isStaging: false,
					isPressable: false,
					syncSupport: 'syncable',
					lastPullTimestamp: null,
					lastPushTimestamp: null,
				} ) );
			},
		}
	);
	renderApp( { connector, path: '/sites/a' } );
	const group = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	const labels = await group.findAllByRole( 'button', {
		name: /^(Assembler|Beta 2|beta 10|r\.example)$/,
	} );
	expect( labels.map( ( button ) => button.textContent?.trim() ) ).toEqual( [
		'Assembler',
		'Beta 2',
		'beta 10',
		'r.example',
	] );
} );

it( 'sorts the combined list and searches by a live domain', async () => {
	const connector = createFakeConnector(
		{
			sites: [ ...sites, ...extraSites( 'Local', 1 ) ],
			user: TEST_USER,
			preferences: { sidebarSiteSort: 'name' },
		},
		{
			listAccountSites: async ( provider: string ) =>
				( provider === 'wpcom'
					? [
							{
								id: 2,
								name: 'Zeta',
								url: 'https://alpha.example',
								createdAt: '2025-01-01',
								visibility: 'public',
								syncSupport: 'syncable',
							},
							{
								id: 1,
								name: 'Eta',
								url: 'https://eta.example',
								visibility: 'private',
								syncSupport: 'syncable',
							},
					  ]
					: [] ) as never,
		}
	);
	renderApp( { connector, path: '/sites/a' } );
	const group = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	await group.findByRole( 'button', { name: 'Zeta' } );
	expect(
		group
			.getAllByRole( 'button' )
			.map( ( button ) => button.textContent )
			.filter( ( label ) => label === 'Eta' || label === 'Zeta' )
	).toEqual( [ 'Eta', 'Zeta' ] );
	fireEvent.click( group.getByRole( 'button', { name: 'Site list options' } ) );
	expect(
		( await screen.findAllByRole( 'menuitem' ) ).map( ( item ) => item.textContent )
	).toEqual( [ 'Sort sites by', 'Sort chats by', 'Filter by', 'New section' ] );
	fireEvent.click( screen.getByRole( 'menuitem', { name: 'Sort sites by' } ) );
	for ( const sort of [ 'Status', 'Newest created' ] ) {
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: sort } ) );
		await waitFor( () =>
			expect(
				group
					.getAllByRole( 'button' )
					.map( ( b ) => b.textContent )
					.filter( ( n ) => n === 'Eta' || n === 'Zeta' )
			).toEqual( [ 'Zeta', 'Eta' ] )
		);
		fireEvent.click( group.getByRole( 'button', { name: 'Site list options' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Sort sites by' } ) );
	}
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Domain' } ) );
	await waitFor( () => expect( connector.state.preferences.sidebarSiteSort ).toBe( 'domain' ) );
	expect( group.getByRole( 'button', { name: 'Eta' } ) ).toBeVisible();
	fireEvent.click( group.getByRole( 'button', { name: 'Search sites' } ) );
	const search = await screen.findByRole( 'combobox', { name: 'Search sites' } );
	fireEvent.change( search, { target: { value: 'alpha.example' } } );
	expect( await screen.findByRole( 'option', { name: /Zeta/i } ) ).toBeVisible();
	expect( screen.getAllByRole( 'option' ) ).toHaveLength( 1 );
	fireEvent.keyDown( search, { key: 'Escape' } );
	await waitFor( () => expect( search ).not.toBeInTheDocument() );
} );

it( 'filters each section independently and keeps Local sites visible when paginating Live sites', async () => {
	const user = userEvent.setup();
	const connector = createFakeConnector(
		{
			sites: [ ...sites, makeSite( { id: 'clients-local', name: 'Client copy' } ) ],
			user: TEST_USER,
			preferences: {
				sidebarSections: [
					{
						id: 'clients',
						name: 'Clients',
						siteIds: [ 'clients-local', 'wpcom:1' ],
					},
				],
			},
		},
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( Array.from( { length: 13 }, ( _, index ) => ( {
							id: index + 1,
							name: 'Hosted ' + ( index + 1 ),
							url: 'https://hosted-' + ( index + 1 ) + '.example',
							syncSupport: 'syncable',
					  } ) ) as never )
					: [],
		}
	);
	const view = renderApp( { connector, path: '/sites/a' } );
	let main = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	let clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
	expect( await clients.findByRole( 'button', { name: 'Hosted 1' } ) ).toBeVisible();
	expect( main.queryByRole( 'button', { name: 'Hosted 13' } ) ).not.toBeInTheDocument();
	fireEvent.click( main.getByRole( 'button', { name: 'Show more' } ) );
	expect( await main.findByRole( 'button', { name: 'Hosted 13' } ) ).toBeVisible();
	expect( main.getByRole( 'button', { name: 'Alpha' } ) ).toBeVisible();

	fireEvent.click( main.getByRole( 'button', { name: 'Site list options' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Filter by' } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Local' } ) );
	expect( main.queryByRole( 'button', { name: 'Hosted 13' } ) ).not.toBeInTheDocument();
	expect( clients.getByRole( 'button', { name: 'Hosted 1' } ) ).toBeVisible();

	fireEvent.click( clients.getByRole( 'button', { name: 'Options for Clients' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Filter by' } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Live' } ) );
	expect( clients.queryByRole( 'button', { name: 'Client copy' } ) ).not.toBeInTheDocument();
	expect( main.getByRole( 'button', { name: 'Alpha' } ) ).toBeVisible();
	view.unmount();
	renderApp( { connector, path: '/sites/a' } );
	main = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
	expect( main.getByRole( 'button', { name: 'Filter sites' } ) ).toHaveAccessibleDescription(
		'Local'
	);
	const clientFilter = clients.getByRole( 'button', { name: 'Filter sites in Clients' } );
	expect( clientFilter ).toHaveAccessibleDescription( 'Live' );
	expect( main.queryByRole( 'button', { name: 'Search sites' } ) ).not.toBeInTheDocument();
	expect(
		clients.queryByRole( 'button', { name: 'Search sites in Clients' } )
	).not.toBeInTheDocument();
	fireEvent.click( main.getByRole( 'button', { name: 'Site list options' } ) );
	const localFilter = await screen.findByRole( 'menuitem', { name: 'Filter by' } );
	expect( within( localFilter ).getByText( 'Local' ) ).toBeVisible();
	expect( localFilter ).toHaveAccessibleDescription( 'Local' );
	fireEvent.click( localFilter );
	const reset = await screen.findByRole( 'menuitem', { name: 'Reset filter' } );
	expect( reset.nextElementSibling ).toHaveRole( 'separator' );
	fireEvent.click( reset );
	expect( main.getByRole( 'button', { name: 'Search sites' } ) ).toBeInTheDocument();
	expect( clientFilter ).toHaveAccessibleDescription( 'Live' );
	fireEvent.click( main.getByRole( 'button', { name: 'Site list options' } ) );
	const clearedFilter = await screen.findByRole( 'menuitem', { name: 'Filter by' } );
	expect( clearedFilter ).not.toHaveAccessibleDescription();
	expect( within( clearedFilter ).queryByText( 'Local' ) ).not.toBeInTheDocument();
	await user.keyboard( '{Escape}' );

	clientFilter.focus();
	await user.keyboard( '{Enter}' );
	const filterMenu = within(
		await screen.findByRole( 'menu', { name: 'Filter sites in Clients' } )
	);
	expect( filterMenu.getByRole( 'menuitemradio', { name: 'Live' } ) ).toBeChecked();
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( clientFilter ).toHaveFocus() );
	await user.keyboard( '{Enter}{Home}{Enter}' );
	await waitFor( () =>
		expect( clients.getByRole( 'button', { name: 'Add site to Clients' } ) ).toHaveFocus()
	);
	expect( clients.getByRole( 'button', { name: 'Client copy' } ) ).toBeVisible();
} );

it.each( [ 'Settings', 'Command palette' ] )(
	'clears the current filter and temporary sort through Reset interface in %s',
	async ( entry ) => {
		const connector = createFakeConnector( { sites: [ ...sites, ...extraSites( 'Local', 3 ) ] } );
		connector.capabilities.sidebarSiteOrder = false;
		const { history } = renderApp( { connector, path: '/sites/a' } );
		const group = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		const options = () => group.getByRole( 'button', { name: 'Site list options' } );

		fireEvent.click( options() );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Sort sites by' } ) );
		const nameSort = await screen.findByRole( 'menuitemradio', { name: 'Name' } );
		fireEvent.click( nameSort );
		await waitFor( () => expect( nameSort ).not.toBeInTheDocument() );
		fireEvent.click( options() );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Filter by' } ) );
		const liveFilter = await screen.findByRole( 'menuitemradio', { name: 'Live' } );
		fireEvent.click( liveFilter );
		await waitFor( () => expect( liveFilter ).not.toBeInTheDocument() );
		expect( group.getByRole( 'button', { name: 'Filter sites' } ) ).toHaveAccessibleDescription(
			'Live'
		);

		if ( entry === 'Settings' ) {
			act( () => history.push( '/sites/a?settings=general' ) );
			const settings = within( await screen.findByRole( 'dialog', { name: 'Settings' } ) );
			const reset = await settings.findByRole( 'button', { name: 'Reset interface' } );
			expect( reset ).toBeEnabled();
			fireEvent.click( reset );
			await waitFor( () => expect( reset ).toBeDisabled() );
			fireEvent.click( settings.getByRole( 'button', { name: 'Close settings' } ) );
		} else {
			fireEvent.keyDown( document, {
				code: 'KeyK',
				key: 'k',
				metaKey: isAppleOS(),
				ctrlKey: ! isAppleOS(),
			} );
			const search = await screen.findByRole( 'combobox', { name: 'Search commands' } );
			fireEvent.change( search, { target: { value: 'Reset interface' } } );
			fireEvent.click( await screen.findByRole( 'option', { name: 'Reset interface' } ) );
		}

		expect( await group.findByRole( 'button', { name: 'Search sites' } ) ).toBeVisible();
		fireEvent.click( options() );
		const filter = await screen.findByRole( 'menuitem', { name: 'Filter by' } );
		expect( filter ).not.toHaveAccessibleDescription();
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Sort sites by' } ) );
		expect( await screen.findByRole( 'menuitemradio', { name: 'Manual order' } ) ).toBeChecked();
	}
);

it( 'keeps previews separate from live sites', async () => {
	const connector = createFakeConnector(
		{ sites, user: TEST_USER },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [ 'Neutral', 'Bakery' ].map( ( name, id ) => ( {
							id: id + 1,
							name,
							url: 'https://' + name + '.example',
							syncSupport: 'syncable',
							preview: id === 0 ? { expired: false } : undefined,
					  } ) ) as never )
					: [],
		}
	);
	renderApp( { connector, path: '/sites/a' } );
	const group = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
	await group.findByRole( 'button', { name: 'Neutral' } );
	for ( const [ filter, visible, hidden ] of [
		[ 'Live', 'Bakery', 'Neutral' ],
		[ 'Previews', 'Neutral', 'Bakery' ],
	] ) {
		fireEvent.click( group.getByRole( 'button', { name: 'Site list options' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Filter by' } ) );
		const option = await screen.findByRole( 'menuitemradio', { name: filter } );
		fireEvent.click( option );
		await waitFor( () => expect( option ).not.toBeInTheDocument() );
		expect( group.getByRole( 'button', { name: visible } ) ).toBeVisible();
		expect( group.queryByRole( 'button', { name: hidden } ) ).not.toBeInTheDocument();
	}
} );
