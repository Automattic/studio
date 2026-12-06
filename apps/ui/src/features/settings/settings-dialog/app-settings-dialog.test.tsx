import { supportedLocaleNames } from '@studio/common/lib/locale';
import { supportedEditorConfig } from '@studio/common/lib/user-settings/editor';
import {
	DEFAULT_COLOR_TINT,
	INTERFACE_PREFERENCE_DEFAULTS,
} from '@studio/common/lib/user-settings/preferences';
import { applyColorTint } from '@studio/ds/theme';
import { getProvider } from '@studio/providers';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts, resetAppMessagesForTests } from '@/data/app-messages';
import {
	PANEL_WIDTHS_RESET_EVENT,
	PANEL_CONTENT_WIDTH_STORAGE_KEY,
	SIDEBAR_COLLAPSED_STORAGE_KEY,
	SIDEBAR_PANEL_STORAGE_KEY,
} from '@/data/resizable-panels';
import { aiSettings, createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { deferred } from '@/test/deferred';
import { renderApp } from '@/test/render';
import type { Connector, UserPreferences } from '@/data/core';

beforeEach( () => {
	resetAppMessagesForTests();
	localStorage.clear();
} );

const ERROR = 'An error occurred while saving settings. Please try again.';

async function setup( {
	section = 'general',
	signedIn = true,
	preferences = {},
	overrides = {},
	nativeFolderPicker = false,
}: {
	section?: string;
	signedIn?: boolean;
	preferences?: Partial< UserPreferences >;
	overrides?: Partial< Connector >;
	nativeFolderPicker?: boolean;
} = {} ) {
	let connection = aiSettings( 'wpcom', signedIn ? [ 'wpcom', 'anthropic' ] : [ 'anthropic' ] );
	const connector = createFakeConnector(
		{
			sites: [ makeSite( { id: 'one' } ) ],
			preferences: { colorScheme: 'system', ...preferences },
			...( signedIn ? {} : { user: null } ),
		},
		{
			getAgentInstructions: async () => 'Original instructions',
			getAiSettings: async () => connection,
			connectProvider: async ( provider ) => {
				connection = aiSettings( connection.provider, [
					...( signedIn ? [ 'wpcom' as const ] : [] ),
					provider,
				] );
				return connection;
			},
			disconnectProvider: async () => {
				connection = aiSettings( 'wpcom', signedIn ? [ 'wpcom' ] : [] );
				return connection;
			},
			setAiProvider: async ( provider ) => {
				connection = { ...connection, provider };
				return connection;
			},
			getStudioAssistantQuota: async () => null,
			getSnapshotUsage: async () => ( { siteCount: 2, siteLimit: 10 } ) as never,
			getSnapshots: async () =>
				[
					{ atomicSiteId: 1, localSiteId: 'one', userId: TEST_USER.id, url: 'one.example.com' },
					{ atomicSiteId: 2, localSiteId: 'two', userId: TEST_USER.id, url: 'two.example.com' },
				].map( ( snapshot ) => ( { ...snapshot, date: Date.now() } ) ) as never,
			...overrides,
		}
	);
	connector.capabilities = { ...connector.capabilities, nativeFolderPicker };
	const view = renderApp( { connector, path: `/sites/one?settings=${ section }` } );
	await screen.findByRole( 'dialog', { name: 'Settings' } );
	const settingsParam = () => new URLSearchParams( view.history.location.search ).get( 'settings' );
	return { ...view, settingsParam };
}

async function choose( combobox: string, option: string ) {
	fireEvent.click( await screen.findByRole( 'combobox', { name: combobox } ) );
	const item = await screen.findByRole( 'option', { name: option } );
	fireEvent.pointerDown( item, { pointerType: 'mouse' } );
	fireEvent.click( item );
}

const row = ( id: string ) =>
	document.querySelector< HTMLElement >( `[data-setting-id="${ id }"]` )!;
// The site form stays mounted (hidden) in Studio scope, with its own connection card.
const studioConnect = async () => {
	await screen.findAllByRole( 'button', { name: 'Connect' } );
	return screen
		.getAllByRole( 'button', { name: 'Connect' } )
		.find( ( button ) => ! button.closest( 'form' ) )!;
};
const searchBox = () => screen.getByRole( 'textbox', { name: 'Search settings' } );

describe( 'WordPress Studio settings', () => {
	it.each( [ undefined, true, false ] )(
		'saves the startup chat setting from %s',
		async ( value ) => {
			const { connector } = await setup( { preferences: { openChatOnSiteStart: value } } );
			const toggle = await screen.findByRole( 'switch', { name: 'Show chat when a site starts' } );
			if ( value ?? true ) expect( toggle ).toBeChecked();
			else expect( toggle ).not.toBeChecked();
			fireEvent.click( toggle );
			await waitFor( () =>
				expect( connector.setUserPreferences ).toHaveBeenCalledWith(
					{ openChatOnSiteStart: ! ( value ?? true ) },
					undefined
				)
			);
		}
	);

	it.each( [ undefined, true, false ] )(
		'saves recent chats visibility from %s',
		async ( value ) => {
			const { connector } = await setup( { preferences: { showRecentChats: value } } );
			const toggle = await screen.findByRole( 'switch', { name: 'Show recent chats' } );
			if ( value ?? true ) {
				expect( toggle ).toBeChecked();
			} else {
				expect( toggle ).not.toBeChecked();
			}
			fireEvent.click( toggle );
			await waitFor( () =>
				expect( connector.setUserPreferences ).toHaveBeenCalledWith(
					{ showRecentChats: ! ( value ?? true ) },
					undefined
				)
			);
		}
	);

	it( 'disables interface reset when saved preferences and panel widths match the defaults', async () => {
		await setup();
		const interfaceGroup = await screen.findByRole( 'group', { name: 'Interface' } );
		expect(
			within( interfaceGroup ).getByRole( 'button', { name: 'Reset interface' } )
		).toBeDisabled();
	} );

	it.each( [
		{ colorScheme: 'dark' as const },
		{ accentColor: '#069e08' },
		{ tintIntensity: 20 },
		{ contrast: 30 },
		{ quitSitesBehavior: 'stop' as const },
		{ showRecentChats: false },
		{ autoStartSiteOnChat: true },
		{ hideFrontendAdminBar: true },
		{ previewToolbar: [] },
		{ autoCollapseSites: false },
		{ sidebarPinnedSort: 'manual' as const },
		{ sidebarSiteSort: 'status' as const },
		{ sidebarGroupOrder: [ 'pinned', 'recent', 'sites' ] },
		{ sidebarChatSort: 'manual' as const },
	] )( 'enables interface reset for changed preferences: %j', async ( preferences ) => {
		await setup( { preferences } );
		expect( await screen.findByRole( 'button', { name: 'Reset interface' } ) ).toBeEnabled();
	} );

	it( 'restores sidebar sorting without removing pins or saved chat order', async () => {
		const sidebarPins = [ 'site:one' ];
		const sidebarChatOrder = { one: [ 'chat-one', 'chat-two' ] };
		const sidebarSections = [ { id: 'client', name: 'Client', siteIds: [ 'one' ] } ];
		const { connector } = await setup( {
			preferences: {
				sidebarPinnedSort: 'manual',
				sidebarSiteSort: 'status',
				sidebarGroupOrder: [ 'recent', 'custom-client', 'sites', 'pinned' ],
				sidebarSections,
				sidebarChatSort: 'manual',
				sidebarPins,
				sidebarChatOrder,
			},
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset interface' } ) );
		await waitFor( () => {
			expect( connector.state.preferences ).toMatchObject( {
				sidebarPinnedSort: 'type',
				sidebarSiteSort: 'manual',
				sidebarGroupOrder: [],
				sidebarSections,
				sidebarChatSort: 'updated',
				sidebarPins,
				sidebarChatOrder,
			} );
		} );
		expect( await screen.findByRole( 'button', { name: 'Reset interface' } ) ).toBeDisabled();
	} );

	it( 'resets only interface preferences and saved panel widths', async () => {
		localStorage.setItem( SIDEBAR_PANEL_STORAGE_KEY, '320' );
		localStorage.setItem( PANEL_CONTENT_WIDTH_STORAGE_KEY, '600' );
		localStorage.setItem( SIDEBAR_COLLAPSED_STORAGE_KEY, 'true' );
		localStorage.setItem( 'unrelated-key', 'one' );
		const reset = vi.fn();
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
		const { connector, settingsParam } = await setup( {
			preferences: {
				hideFrontendAdminBar: true,
				previewToolbar: [ 'device-toolbar', 'admin-bar' ],
			},
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset interface' } ) );
		await waitFor( () => expect( reset ).toHaveBeenCalledOnce() );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Reset interface' } ) ).toBeDisabled()
		);
		expect( connector.setUserPreferences ).toHaveBeenCalledExactlyOnceWith(
			{ ...INTERFACE_PREFERENCE_DEFAULTS, sidebarGroupOrder: [] },
			undefined
		);
		expect( connector.state.preferences.previewToolbar ).toEqual( [ 'annotate' ] );
		expect( screen.getByRole( 'switch', { name: 'Hide admin bar by default' } ) ).not.toBeChecked();
		expect( localStorage.getItem( SIDEBAR_PANEL_STORAGE_KEY ) ).toBeNull();
		expect( localStorage.getItem( PANEL_CONTENT_WIDTH_STORAGE_KEY ) ).toBeNull();
		expect( localStorage.getItem( SIDEBAR_COLLAPSED_STORAGE_KEY ) ).not.toBe( 'true' );
		expect( localStorage.getItem( 'unrelated-key' ) ).toBe( 'one' );
		expect( settingsParam() ).toBe( 'general' );
		window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
	} );

	it( 'resets saved colors and the live tint when resetting the interface', async () => {
		const customTint = { accentColor: '#069e08', tintIntensity: 40, contrast: 30 };
		applyColorTint( customTint );
		const { connector } = await setup( { preferences: { colorScheme: 'dark', ...customTint } } );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset interface' } ) );
		await waitFor( () => {
			expect( document.documentElement.dataset.accentColor ).toBe( DEFAULT_COLOR_TINT.accentColor );
			expect( document.documentElement.style.getPropertyValue( '--tint-intensity' ) ).toBe(
				String( DEFAULT_COLOR_TINT.tintIntensity )
			);
			expect( document.documentElement.style.getPropertyValue( '--contrast' ) ).toBe(
				String( DEFAULT_COLOR_TINT.contrast )
			);
		} );
		expect( connector.setUserPreferences ).toHaveBeenCalledWith(
			expect.objectContaining( DEFAULT_COLOR_TINT ),
			undefined
		);
	} );

	it( 'keeps panel widths when resetting preferences fails and allows retry', async () => {
		localStorage.setItem( SIDEBAR_PANEL_STORAGE_KEY, '320' );
		const { connector } = await setup();
		connector.setUserPreferences.mockRejectedValueOnce( new Error( 'Reset failed' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset interface' } ) );
		expect( await screen.findByText( ERROR ) ).toBeVisible();
		expect( localStorage.getItem( SIDEBAR_PANEL_STORAGE_KEY ) ).toBe( '320' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Reset interface' } ) );
		await waitFor( () => expect( localStorage.getItem( SIDEBAR_PANEL_STORAGE_KEY ) ).toBeNull() );
	} );

	it( 'starts WordPress.com signup from the launch card and hides it after sign-in', async () => {
		const { connector } = await setup( { signedIn: false } );
		let finishLogin!: () => void;
		connector.authenticate.mockImplementation(
			() =>
				new Promise< void >( ( resolve ) => {
					finishLogin = resolve;
				} )
		);
		const connect = await studioConnect();
		expect( connect.closest( '[data-settings-row]' ) ).toHaveTextContent(
			'Do more with WordPress'
		);
		fireEvent.click( connect );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
		expect( connect ).not.toHaveAttribute( 'aria-busy', 'true' );
		expect( connect ).toBeEnabled();
		connector.state.user = TEST_USER;
		await act( async () => finishLogin() );
		await waitFor( () =>
			expect( screen.queryByRole( 'button', { name: 'Connect' } ) ).not.toBeInTheDocument()
		);
		expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
			true,
			'settings',
			expect.any( Object )
		);
	} );

	it( 'keeps the launch card available when connection fails', async () => {
		const { connector } = await setup( { signedIn: false } );
		connector.authenticate.mockRejectedValue( new Error( 'Connection failed' ) );
		fireEvent.click( await studioConnect() );
		expect( await screen.findByText( 'Connection failed' ) ).toBeVisible();
		expect( await studioConnect() ).toBeEnabled();
	} );

	it( 'hides the launch card for connected accounts', async () => {
		await setup();
		await screen.findByRole( 'combobox', { name: 'Language' } );
		expect( screen.queryByRole( 'button', { name: 'Connect' } ) ).not.toBeInTheDocument();
	} );

	it.each( [
		[ 'the browser', { platform: 'browser', isWindowsStore: false } ],
		[ 'Windows Store builds', { platform: 'win32', isWindowsStore: true } ],
	] )( 'hides the CLI fieldset in %s', async ( _host, appGlobals ) => {
		await setup( { overrides: { getAppGlobals: async () => appGlobals as never } } );
		await screen.findByRole( 'combobox', { name: 'Language' } );
		expect(
			screen.queryByRole( 'group', { name: 'WordPress Studio CLI' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'switch', { name: 'WordPress Studio CLI for terminal' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the CLI toggle on desktop', async () => {
		const { connector } = await setup();
		const toggle = await screen.findByRole( 'switch', {
			name: 'WordPress Studio CLI for terminal',
		} );
		expect( toggle ).toBeEnabled();
		fireEvent.click( toggle );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ studioCliInstalled: true },
				undefined
			)
		);
	} );

	it( 'hides the Application heading when logged in', async () => {
		await setup();
		await screen.findByRole( 'combobox', { name: 'Language' } );
		expect( screen.queryByText( TEST_USER.email ) ).not.toBeInTheDocument();
		expect( screen.queryByText( TEST_USER.displayName ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'tab', { name: 'Account' } ) ).not.toBeInTheDocument();
		const general = screen.getByRole( 'tabpanel', { name: 'General' } );
		expect( within( general ).queryByText( 'Application' ) ).not.toBeInTheDocument();
		expect(
			within( general ).queryByRole( 'button', { name: 'Log out' } )
		).not.toBeInTheDocument();
		expect(
			within( general ).queryByRole( 'button', { name: 'Connect' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the Application heading when logged out', async () => {
		await setup( { signedIn: false } );
		expect( await screen.findByRole( 'group', { name: 'Application' } ) ).toBeVisible();
	} );

	it( 'shows account-wide preview usage in Sharing', async () => {
		await setup( {
			section: 'sharing',
			overrides: {
				getSnapshotUsage: async () => ( {
					siteCount: 8,
					siteLimit: 10,
					siteCreationBlocked: false,
				} ),
			},
		} );
		const usage = await screen.findByRole( 'group', { name: 'Usage' } );
		expect( await within( usage ).findByText( '8 of 10 active preview sites' ) ).toBeVisible();
		expect( within( usage ).getByRole( 'button', { name: 'Preview site actions' } ) ).toBeEnabled();
		expect( screen.queryByText( '2 of 10 preview sites used' ) ).not.toBeInTheDocument();
	} );

	it.each( [
		[ 'Create account', true ],
		[ 'Log in', false ],
	] as const )( 'opens the %s flow from Sharing Settings', async ( label, signup ) => {
		const { connector } = await setup( { section: 'sharing', signedIn: false } );
		expect( await screen.findByRole( 'tab', { name: 'Sharing' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		expect( await screen.findByRole( 'heading', { name: 'Share your WordPress' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: label } ) );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				signup,
				'previews_tab',
				expect.any( Object )
			)
		);
	} );

	it( 'connects a signed-out account from General', async () => {
		const { connector } = await setup( { signedIn: false } );
		expect( screen.queryByRole( 'tab', { name: 'Account' } ) ).not.toBeInTheDocument();
		fireEvent.click( await studioConnect() );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				true,
				'settings',
				expect.any( Object )
			)
		);
	} );

	it( 'disables Connect while offline', async () => {
		const online = vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		try {
			await setup( { signedIn: false } );
			expect( await studioConnect() ).toBeDisabled();
		} finally {
			online.mockRestore();
		}
	} );

	it( 'offers Default, the installed editors and a saved editor that is gone', async () => {
		const { connector } = await setup( { preferences: { editor: 'cursor' } } );
		fireEvent.click( await screen.findByRole( 'combobox', { name: 'Code editor' } ) );
		const options = await screen.findAllByRole( 'option' );
		expect( options.map( ( option ) => option.textContent ) ).toEqual( [
			'System',
			supportedEditorConfig.cursor.label(),
			supportedEditorConfig.vscode.label(),
		] );
		fireEvent.pointerDown( options[ 0 ], { pointerType: 'mouse' } );
		fireEvent.click( options[ 0 ] );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith( { editor: null }, undefined )
		);
	} );

	it( 'enables annotation batching from interface settings', async () => {
		const { connector } = await setup( { preferences: { batchAnnotations: false } } );
		fireEvent.click( await screen.findByRole( 'switch', { name: 'Send annotations together' } ) );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ batchAnnotations: true },
				undefined
			)
		);
	} );

	it( 'clears the persisted cache and reloads after saving a new language', async () => {
		const location = window.location;
		const reload = vi.fn();
		Object.defineProperty( window, 'location', {
			configurable: true,
			value: { ...location, reload },
		} );
		localStorage.setItem( 'REACT_QUERY_OFFLINE_CACHE', '{}' );
		try {
			const { connector } = await setup();
			await choose( 'Language', supportedLocaleNames.es );
			await waitFor( () => expect( reload ).toHaveBeenCalledOnce() );
			expect( connector.setUserPreferences ).toHaveBeenCalledWith( { locale: 'es' }, undefined );
			expect( localStorage.getItem( 'REACT_QUERY_OFFLINE_CACHE' ) ).toBeNull();
		} finally {
			Object.defineProperty( window, 'location', { configurable: true, value: location } );
		}
	} );

	it( 'says so when a linked setting is not available on this device', async () => {
		await setup( { section: 'general&settingsFocus=future-setting' } );
		expect(
			await screen.findByText( 'This setting is not available on this device' )
		).toBeVisible();
	} );

	it( 'enables reset for default colors with a non-default theme', async () => {
		const { connector } = await setup( {
			section: 'appearance',
			preferences: { colorScheme: 'dark' },
		} );
		const reset = await screen.findByRole( 'button', { name: 'Reset' } );
		expect( reset ).toBeEnabled();
		fireEvent.click( reset );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ ...DEFAULT_COLOR_TINT, colorScheme: 'system' },
				undefined
			)
		);
	} );

	it.each( [ { accentColor: '#069e08' }, { tintIntensity: 50 }, { contrast: 25 } ] )(
		'enables reset for a changed appearance preference: %j',
		async ( preferences ) => {
			await setup( { section: 'appearance', preferences } );
			expect( await screen.findByRole( 'button', { name: 'Reset' } ) ).toBeEnabled();
		}
	);

	it( 'resets colors and the theme', async () => {
		const { connector } = await setup( {
			section: 'appearance',
			preferences: { colorScheme: 'dark', tintIntensity: 40 },
		} );
		expect( screen.queryByRole( 'button', { name: 'Done' } ) ).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset' } ) );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ ...DEFAULT_COLOR_TINT, colorScheme: 'system' },
				undefined
			)
		);
	} );

	it( 'restores saved appearance after a failed background save', async () => {
		const { connector } = await setup( { section: 'appearance' } );
		let failSave: ( error: Error ) => void = () => {};
		connector.setUserPreferences.mockImplementationOnce(
			() =>
				new Promise< void >( ( _resolve, reject ) => {
					failSave = reject;
				} )
		);
		const theme = await screen.findByRole( 'combobox', { name: 'Interface theme' } );
		await choose( 'Interface theme', 'Dark' );
		await waitFor( () => expect( theme ).toHaveTextContent( 'Dark' ) );
		await waitFor( () => expect( connector.setUserPreferences ).toHaveBeenCalledOnce() );
		await act( async () => failSave( new Error( 'Unable to save appearance' ) ) );
		await waitFor( () => expect( theme ).toHaveTextContent( 'System' ) );
		expect( await screen.findByText( ERROR ) ).toBeVisible();
		expect( theme ).toBeEnabled();
	} );

	it( 'saves picked accent colors without changing intensity or contrast', async () => {
		const { connector, user } = await setup( {
			section: 'appearance',
			preferences: { accentColor: '#ff0000', tintIntensity: 40, contrast: 30 },
		} );
		await user.click( await screen.findByRole( 'textbox', { name: 'Hex color' } ) );
		await user.tab();
		await user.tab();
		await user.keyboard( '{ArrowRight}' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledExactlyOnceWith(
				{ accentColor: '#ff0400', tintIntensity: 40, contrast: 30 },
				undefined
			)
		);
		expect( document.documentElement.dataset.accentColor ).toBe( '#ff0400' );
		await user.keyboard( '{Escape}' );
		expect( screen.getByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
	} );

	it( 'restores the saved accent color when saving a picked color fails', async () => {
		const { connector, user } = await setup( {
			section: 'appearance',
			preferences: { accentColor: '#ff0000' },
		} );
		connector.setUserPreferences.mockRejectedValueOnce( new Error( 'Disk full' ) );
		const input = await screen.findByRole( 'textbox', { name: 'Hex color' } );
		await user.click( input );
		await user.tab();
		await user.tab();
		await user.keyboard( '{ArrowRight}' );
		expect( await screen.findByText( ERROR ) ).toBeVisible();
		await waitFor( () => expect( input ).toHaveValue( '#ff0000' ) );
		expect( document.documentElement.dataset.accentColor ).toBe( '#ff0000' );
	} );

	it( 'keeps the current panel while searching and opens the selected field', async () => {
		const { connector } = await setup( { section: 'keyboard' } );
		fireEvent.change( searchBox(), { target: { value: 'theme' } } );
		expect( screen.queryByRole( 'combobox', { name: 'Interface theme' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Interface theme' } ) );
		const control = await screen.findByRole( 'combobox', { name: 'Interface theme' } );
		await waitFor( () => expect( row( 'theme' ) ).toHaveAttribute( 'data-settings-match' ) );
		expect( row( 'theme' ) ).toContainElement( control );
		await choose( 'Interface theme', 'Dark' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ colorScheme: 'dark' },
				undefined
			)
		);
		expect( searchBox() ).toHaveValue( 'theme' );
		expect( screen.getByRole( 'tab', { name: 'Interface theme' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Clear search' } ) );
		expect( screen.getByRole( 'heading', { name: 'Appearance' } ) ).toBeVisible();
	} );

	it.each( [ undefined, true, false ] )(
		'saves the sidebar expansion preference from %s',
		async ( value ) => {
			const { connector } = await setup( { preferences: { autoCollapseSites: value } } );
			const toggle = await within(
				await screen.findByRole( 'group', { name: 'Sidebar' } )
			).findByRole( 'switch', { name: 'Keep one site expanded at a time' } );
			if ( value ?? true ) {
				expect( toggle ).toBeChecked();
			} else {
				expect( toggle ).not.toBeChecked();
			}
			fireEvent.click( toggle );
			await waitFor( () =>
				expect( connector.setUserPreferences ).toHaveBeenCalledWith(
					{ autoCollapseSites: ! ( value ?? true ) },
					undefined
				)
			);
		}
	);

	it( 'uses the shared sidebar tabs and persists an explicit directory edit', async () => {
		const { connector, settingsParam } = await setup();
		await screen.findByRole( 'tab', { name: 'Usage' } );
		expect(
			within( screen.getByRole( 'tablist', { name: 'Settings sections' } ) )
				.getAllByRole( 'tab' )
				.map( ( tab ) => tab.textContent )
		).toEqual( [
			'General',
			'Appearance',
			'Providers',
			'Usage',
			'Agents',
			'Sharing',
			'Skills',
			'Instructions',
			'Keyboard',
		] );
		const directory = await screen.findByRole( 'textbox', { name: 'Default site folder' } );
		fireEvent.change( directory, { target: { value: '/new-sites' } } );
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
		fireEvent.click( within( row( 'default-directory' ) ).getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ defaultSiteDirectory: '/new-sites' },
				undefined
			)
		);
		expect( settingsParam() ).toBe( 'general' );
	} );

	it( 'keeps a typed directory when saving it fails', async () => {
		const { connector } = await setup();
		connector.setUserPreferences.mockRejectedValueOnce( new Error( 'Save failed' ) );
		const directory = await screen.findByRole( 'textbox', { name: 'Default site folder' } );
		fireEvent.change( directory, { target: { value: ' /new-sites ' } } );
		fireEvent.click( within( row( 'default-directory' ) ).getByRole( 'button', { name: 'Save' } ) );
		expect( await screen.findByText( ERROR ) ).toBeVisible();
		expect( directory ).toHaveValue( ' /new-sites ' );
	} );

	it.each( [ '/chosen-sites', null ] )(
		'applies a picked directory immediately unless canceled (%s)',
		async ( selected ) => {
			const { connector } = await setup( {
				nativeFolderPicker: true,
				overrides: { selectDefaultSiteDirectory: async () => selected },
			} );
			const chooseFolder = await screen.findByRole( 'button', { name: 'Choose folder…' } );
			const directoryRow = within( row( 'default-directory' ) );
			expect( directoryRow.getByText( '/sites' ) ).toBeVisible();
			expect(
				screen.queryByRole( 'textbox', { name: 'Default site folder' } )
			).not.toBeInTheDocument();
			expect( directoryRow.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
			fireEvent.click( chooseFolder );
			await waitFor( () =>
				expect( connector.selectDefaultSiteDirectory ).toHaveBeenCalledWith( '/sites' )
			);
			if ( selected ) {
				await waitFor( () =>
					expect( connector.setUserPreferences ).toHaveBeenCalledWith(
						{ defaultSiteDirectory: selected },
						undefined
					)
				);
				expect( await directoryRow.findByText( selected ) ).toBeVisible();
			} else {
				expect( connector.setUserPreferences ).not.toHaveBeenCalled();
				expect( directoryRow.getByText( '/sites' ) ).toBeVisible();
			}
		}
	);
} );

describe( 'WordPress Studio settings: AI, instructions, skills and MCP', () => {
	const providerRow = ( id: string ) => {
		const element = row( id );
		if ( ! element ) {
			throw new Error( `No row ${ id }` );
		}
		return element;
	};
	const findProviderRow = ( id: string ) => waitFor( () => providerRow( id ) );

	it( 'clears a saved key without switching providers', async () => {
		const { connector } = await setup( { section: 'ai' } );
		fireEvent.click(
			await within( await findProviderRow( 'anthropic-provider' ) ).findByRole( 'button', {
				name: 'Manage',
			} )
		);
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Disconnect' } ) );
		await waitFor( () =>
			expect( connector.disconnectProvider ).toHaveBeenCalledWith( 'anthropic' )
		);
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
	} );

	it( 'picks the models a provider with a catalog offers', async () => {
		const sonnet = {
			id: 'openrouter/anthropic/claude-sonnet-5.5' as const,
			label: 'Anthropic: Claude Sonnet 5.5',
			supportsImages: true,
			recommended: true,
		};
		const acme = {
			id: 'openrouter/acme/model' as const,
			label: 'Acme: Model',
			supportsImages: false,
			details: 'Free',
		};
		const settings = aiSettings( 'wpcom', [ 'wpcom', 'openrouter' ] );
		settings.accounts.openrouter = {
			connected: true,
			method: 'api-key',
			models: [ { id: sonnet.id }, { id: acme.id, label: acme.label } ],
		};
		const { connector } = await setup( {
			section: 'ai',
			overrides: {
				getAiSettings: async () => settings,
				listProviderModels: async () => [ sonnet, acme ],
				selectProviderModels: vi.fn( async () => settings ),
			},
		} );

		const models = await findProviderRow( 'openrouter-models' );
		fireEvent.click(
			await within( models ).findByRole( 'combobox', { name: 'OpenRouter models' } )
		);
		fireEvent.click( await screen.findByRole( 'option', { name: /Acme: Model/ } ) );
		await waitFor( () =>
			expect( connector.selectProviderModels ).toHaveBeenCalledWith( 'openrouter', [ sonnet ] )
		);
	} );

	it( 'offers no reset when the catalog recommends no model', async () => {
		const acme = {
			id: 'openrouter/acme/model' as const,
			label: 'Acme: Model',
			supportsImages: false,
		};
		const settings = aiSettings( 'wpcom', [ 'wpcom', 'openrouter' ] );
		settings.accounts.openrouter = {
			connected: true,
			method: 'api-key',
			models: [ { id: acme.id, label: acme.label } ],
		};
		await setup( {
			section: 'ai',
			overrides: {
				getAiSettings: async () => settings,
				listProviderModels: async () => [ acme ],
			},
		} );

		fireEvent.click(
			await within( await findProviderRow( 'openrouter-models' ) ).findByRole( 'combobox', {
				name: 'OpenRouter models',
			} )
		);
		await screen.findByRole( 'option', { name: /Acme: Model/ } );
		expect(
			screen.queryByRole( 'button', { name: 'Reset to recommended' } )
		).not.toBeInTheDocument();
	} );

	it( 'toggles custom instructions without changing saved text', async () => {
		let enabled = true;
		const { connector } = await setup( {
			section: 'instructions',
			overrides: {
				getAgentInstructionsEnabled: async () => enabled,
				setAgentInstructionsEnabled: async ( value ) => {
					enabled = value;
				},
			},
		} );
		const toggle = await screen.findByRole( 'switch', { name: 'Agent instructions' } );
		await waitFor( () => expect( toggle ).toBeEnabled() );
		fireEvent.click( toggle );
		await waitFor( () => expect( toggle ).not.toBeChecked() );
		expect( connector.setAgentInstructionsEnabled ).toHaveBeenCalledWith( false );
		expect( connector.saveAgentInstructions ).not.toHaveBeenCalled();
		expect(
			await screen.findByRole( 'textbox', { name: 'WordPress Studio instructions' } )
		).toHaveValue( 'Original instructions' );
		fireEvent.click( toggle );
		await waitFor( () => expect( toggle ).toBeChecked() );
		expect( connector.setAgentInstructionsEnabled ).toHaveBeenLastCalledWith( true );
	} );

	it( 'links the global instruction guidance to the assistant documentation', async () => {
		const { connector } = await setup( { section: 'instructions' } );
		await screen.findByRole( 'textbox', { name: 'WordPress Studio instructions' } );
		const links = screen
			.getAllByRole( 'button', { name: 'Learn more…' } )
			.filter( ( link ) => ! link.closest( 'form' ) );
		expect( links ).toHaveLength( 1 );
		fireEvent.click( links[ 0 ] );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://wordpress.studio/docs/studio-code/'
		);
		expect(
			screen.getByText(
				'Set coding standards, preferred tools, and response style for new chats across all sites.'
			)
		).toBeVisible();
	} );

	it.each( [ true, false ] )(
		'focuses the inline credit purchase control with pricing available: %s',
		async ( priced ) => {
			const pricing = deferred< void >();
			const { connector } = await setup( {
				section: 'usage&settingsFocus=add-credits',
				overrides: {
					getStudioAssistantQuota: async () =>
						( {
							costCap: 100,
							costUsage: 100,
							allowanceRemaining: 0,
							purchasedRemaining: 0,
							hasPaymentMethod: false,
						} ) as never,
					getStudioAssistantTopUpPricing: async () => {
						await pricing.promise;
						return priced
							? {
									options: [
										{ credits: 100000, display: '£7.50' },
										{ credits: 500000, display: '£37.50' },
									],
							  }
							: null;
					},
				},
			} );
			const buy = await screen.findByRole( 'button', { name: 'Buy credits' } );
			await waitFor( () => expect( buy ).toHaveFocus() );
			expect( buy ).toHaveAttribute( 'aria-disabled', 'true' );
			await act( async () => pricing.resolve() );
			if ( priced ) {
				const pack = await screen.findByRole( 'radio', { name: '100,000 credits for £7.50' } );
				await waitFor( () => expect( pack ).toHaveFocus() );
				fireEvent.click( screen.getByRole( 'radio', { name: '500,000 credits for £37.50' } ) );
			} else {
				await waitFor( () =>
					expect( screen.getByRole( 'button', { name: 'Buy credits' } ) ).toHaveFocus()
				);
			}
			fireEvent.click( screen.getByRole( 'button', { name: 'Copy link to Top up your credits' } ) );
			expect( connector.copyText ).toHaveBeenCalledWith(
				'wp-studio://app/v1/settings?id=add-credits'
			);
			expect( connector.openExternalUrl ).not.toHaveBeenCalled();
			fireEvent.click( screen.getByRole( 'button', { name: 'Buy credits' } ) );
			expect( connector.openExternalUrl ).toHaveBeenCalledWith(
				expect.stringContaining( priced ? '-q-500000' : '-q-100000' )
			);
		}
	);

	it( 'opens Providers for a signed-out Usage link and hides Usage from search', async () => {
		const { connector } = await setup( { section: 'usage', signedIn: false } );
		const connect = await within( await findProviderRow( 'wpcom-provider' ) ).findByRole(
			'button',
			{
				name: 'Connect to WordPress.com',
			}
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		expect( screen.getByRole( 'tab', { name: 'Providers', selected: true } ) ).toBeVisible();
		expect( screen.queryByRole( 'tab', { name: 'Usage' } ) ).not.toBeInTheDocument();
		fireEvent.change( searchBox(), { target: { value: 'balance' } } );
		expect( screen.getByText( 'No settings found.' ) ).toBeVisible();
		fireEvent.keyDown( searchBox(), { key: 'Escape' } );
		fireEvent.click( connect );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledWith(
				false,
				'settings',
				expect.any( Object )
			)
		);
	} );

	it( 'returns to Providers when WordPress.com disconnects while viewing Usage', async () => {
		const { connector } = await setup( { section: 'usage' } );
		await screen.findByRole( 'tab', { name: 'Usage', selected: true } );
		connector.state.user = null;
		act( () => connector.emit( 'onAuthStateChanged' ) );
		expect( await screen.findByRole( 'tab', { name: 'Providers', selected: true } ) ).toBeVisible();
		expect( screen.queryByRole( 'tab', { name: 'Usage' } ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the Connect label without a spinner while WordPress.com OAuth is pending', async () => {
		let finishLogin!: () => void;
		const { connector } = await setup( {
			section: 'ai',
			signedIn: false,
			overrides: {
				authenticate: () => new Promise< void >( ( resolve ) => ( finishLogin = resolve ) ),
			},
		} );
		const connect = await within( await findProviderRow( 'wpcom-provider' ) ).findByRole(
			'button',
			{ name: 'Connect to WordPress.com' }
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		fireEvent.click( connect );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
		expect( connect ).toHaveAccessibleName( 'Connect to WordPress.com' );
		expect( connect ).not.toHaveAttribute( 'aria-busy', 'true' );
		expect( connect.querySelector( '[role="status"]' ) ).toBeNull();
		expect( connect ).toBeEnabled();
		fireEvent.click( connect );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 2 ) );
		await act( async () => finishLogin() );
		await waitFor( () => expect( connect ).toBeEnabled() );
	} );

	it( 'links to provider help once per section', async () => {
		const { connector } = await setup( { section: 'providers', signedIn: false } );
		const ai = await screen.findByRole( 'group', { name: 'AI providers' } );
		const hosting = await screen.findByRole( 'group', { name: 'Hosting providers' } );
		fireEvent.click( within( ai ).getByRole( 'button', { name: 'Learn more…' } ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://wordpress.studio/docs/studio-code/#ai-providers'
		);
		fireEvent.click( within( hosting ).getByRole( 'button', { name: 'Learn more…' } ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://wordpress.studio/docs/sync/#hosting-providers'
		);
	} );

	it( 'waits for completed WordPress.com OAuth before selecting its provider', async () => {
		const { connector } = await setup( {
			section: 'ai',
			signedIn: false,
			overrides: { authenticate: async () => {} },
		} );
		const connect = await within( await findProviderRow( 'wpcom-provider' ) ).findByRole(
			'button',
			{
				name: 'Connect to WordPress.com',
			}
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		fireEvent.click( connect );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledWith(
				false,
				'settings',
				expect.any( Object )
			)
		);
		connector.state.user = TEST_USER;
		act( () => connector.emit( 'onAuthStateChanged' ) );
		await waitFor( () => expect( connector.setAiProvider ).toHaveBeenCalledWith( 'wpcom' ) );
		const manage = await within( providerRow( 'wpcom-provider' ) ).findByRole( 'button', {
			name: 'Manage AI credits',
		} );
		fireEvent.click( manage );
		expect( await screen.findByRole( 'tab', { name: 'Usage', selected: true } ) ).toBeVisible();
	} );

	it( 'keeps WordPress.com disconnected when OAuth fails', async () => {
		const { connector } = await setup( { section: 'ai', signedIn: false } );
		connector.authenticate.mockRejectedValueOnce( new Error( 'Unable to connect' ) );
		const connect = await within( await findProviderRow( 'wpcom-provider' ) ).findByRole(
			'button',
			{
				name: 'Connect to WordPress.com',
			}
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		fireEvent.click( connect );
		await screen.findByText( 'Unable to connect' );
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
		expect(
			within( providerRow( 'wpcom-provider' ) ).getByRole( 'button', {
				name: 'Connect to WordPress.com',
			} )
		).toBeEnabled();
	} );

	it( 'switches between connected hosting defaults independently of the AI provider', async () => {
		const settings = aiSettings( 'wpcom', [ 'wpcom', 'anthropic', 'spacefast' ] );
		const { connector } = await setup( {
			section: 'providers',
			overrides: {
				getAiSettings: async () => settings,
				setAiProvider: async ( provider ) => ( { ...settings, provider } ),
			},
		} );
		await choose( 'Default hosting provider', 'Spacefast' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ defaultHostingProvider: 'spacefast' },
				undefined
			)
		);
		await choose( 'Default AI provider', 'Anthropic' );
		await waitFor( () => expect( connector.setAiProvider ).toHaveBeenCalledWith( 'anthropic' ) );
		expect(
			screen.getByRole( 'combobox', { name: 'Default hosting provider' } )
		).toHaveTextContent( 'Spacefast' );
		await choose( 'Default hosting provider', 'WordPress.com' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenLastCalledWith(
				{ defaultHostingProvider: 'wpcom' },
				undefined
			)
		);
		expect( connector.setAiProvider ).toHaveBeenCalledOnce();
	} );

	it( 'lists SSH as a beta with nothing to connect, and offers it as the default hosting provider', async () => {
		const { connector } = await setup( { section: 'providers' } );
		const ssh = await findProviderRow( 'ssh-provider' );
		expect( within( ssh ).getByText( 'Beta' ) ).toBeInTheDocument();
		expect( within( ssh ).queryByRole( 'button', { name: /connect/i } ) ).not.toBeInTheDocument();
		await choose( 'Default hosting provider', 'SSH' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ defaultHostingProvider: 'ssh' },
				undefined
			)
		);
	} );

	it( 'shows empty defaults and selects the connected host that creates sites over a stale choice', async () => {
		const { connector } = await setup( {
			section: 'providers',
			signedIn: false,
			preferences: { defaultHostingProvider: 'spacefast' },
			overrides: { getAiSettings: async () => aiSettings( 'wpcom', [] ) },
		} );
		const ai = screen.getByRole( 'combobox', { name: 'Default AI provider' } );
		const hosting = screen.getByRole( 'combobox', { name: 'Default hosting provider' } );
		// SSH needs no account, but only connects sites the user already has: it isn't implied.
		await waitFor( () => {
			expect( ai ).toHaveTextContent( 'No providers' );
			expect( hosting ).toHaveTextContent( 'Choose a provider' );
		} );
		expect( ai ).toBeDisabled();
		expect( hosting ).toBeEnabled();
		expect( ai ).toHaveAccessibleDescription( 'For working on sites.' );
		expect( hosting ).toHaveAccessibleDescription( 'For publishing sites.' );

		connector.state.user = TEST_USER;
		act( () => connector.emit( 'onAuthStateChanged' ) );
		await waitFor( () => expect( hosting ).toHaveTextContent( 'WordPress.com' ) );
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'picks the image provider among those that generate images, or Auto', async () => {
		let settings = aiSettings( 'wpcom', [ 'wpcom', 'anthropic', 'gemini' ] );
		const { connector } = await setup( {
			section: 'providers',
			overrides: {
				getAiSettings: async () => settings,
				setImageProvider: async ( imageProvider ) => ( settings = { ...settings, imageProvider } ),
			},
		} );
		const images = await screen.findByRole( 'combobox', { name: 'Default image provider' } );
		await waitFor( () => expect( images ).toHaveTextContent( 'Auto' ) );

		await choose( 'Default image provider', 'Google Gemini' );
		await waitFor( () => expect( images ).toHaveTextContent( 'Google Gemini' ) );
		expect( screen.queryByRole( 'option', { name: 'Anthropic' } ) ).not.toBeInTheDocument();
		await choose( 'Default image provider', 'Auto' );
		await waitFor( () => expect( images ).toHaveTextContent( 'Auto' ) );
		expect( vi.mocked( connector.setImageProvider ).mock.calls ).toEqual( [
			[ 'gemini' ],
			[ null ],
		] );
	} );

	it( 'uses the only connected AI provider as the default', async () => {
		const { connector } = await setup( { section: 'providers', signedIn: false } );
		const select = await screen.findByRole( 'combobox', { name: 'Default AI provider' } );
		expect( select ).toHaveTextContent( 'Anthropic' );
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
	} );

	it( 'shares WordPress.com sign-in across both rows without switching AI from hosting', async () => {
		const { connector } = await setup( {
			section: 'providers',
			signedIn: false,
			overrides: { authenticate: async () => {} },
		} );
		const hosting = await findProviderRow( 'wpcom-hosting' );
		const login = within( hosting ).getByRole( 'button', { name: 'Connect to WordPress.com' } );
		await waitFor( () => expect( login ).toBeEnabled() );
		fireEvent.click( login );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledWith( false, 'settings' )
		);
		connector.state.user = TEST_USER;
		act( () => connector.emit( 'onAuthStateChanged' ) );
		expect( await within( hosting ).findByText( 'Connected' ) ).toBeVisible();
		expect( within( providerRow( 'wpcom-provider' ) ).getByText( 'Connected' ) ).toBeVisible();
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
	} );

	it( 'opens the Agents tab and reveals manual MCP setup from a legacy Providers link', async () => {
		const { history } = await setup();
		act( () => history.push( '/sites/one?settings=providers&settingsFocus=mcp-server' ) );
		const manual = await screen.findByRole( 'group', { name: 'Manual MCP setup' } );
		expect( screen.getByRole( 'tab', { name: 'Agents', selected: true } ) ).toBeVisible();
		expect( manual ).not.toHaveAttribute( 'data-settings-match' );
		expect( manual ).not.toHaveAttribute( 'tabindex' );
		expect(
			within( manual ).getByRole( 'button', { name: 'Copy MCP configuration' } )
		).toBeVisible();
	} );

	it( 'signs in to ChatGPT in the browser', async () => {
		const { connector } = await setup( { section: 'ai' } );
		fireEvent.click(
			await within( await findProviderRow( 'openai-provider' ) ).findByRole( 'button', {
				name: 'Connect',
			} )
		);
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'ChatGPT plan' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Continue to ChatGPT' } ) );
		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenCalledWith( 'openai', 'chatgpt', {
				state: 'state-1',
			} )
		);
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://auth.example.test/sign-in' );
	} );

	it( 'returns to Providers to connect with an API key after cancelling ChatGPT sign-in', async () => {
		const { connector } = await setup( { section: 'ai' } );
		connector.connectProvider.mockImplementation( async ( _provider, method ) =>
			method === 'chatgpt' ? new Promise( () => {} ) : aiSettings( 'wpcom', [ 'openai' ] )
		);
		const connect = async () =>
			fireEvent.click(
				await within( await findProviderRow( 'openai-provider' ) ).findByRole( 'button', {
					name: 'Connect',
				} )
			);
		await connect();
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'ChatGPT plan' } ) );
		await screen.findByRole( 'button', { name: 'Continue to ChatGPT' } );
		expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
		await connect();
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'API key' } ) );
		fireEvent.change( await screen.findByLabelText( 'OpenAI API key', { selector: 'input' } ), {
			target: { value: 'sk-proj-key' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );

		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenLastCalledWith( 'openai', 'api-key', {
				apiKey: 'sk-proj-key',
			} )
		);
	} );

	it( 'offers only an OpenAI API key where a ChatGPT sign-in can’t come back', async () => {
		const { connector } = await setup( {
			section: 'ai',
			overrides: {
				capabilities: {
					nativeFolderPicker: false,
					annotatePreview: false,
					studioLogs: false,
					loopbackSignIn: false,
					localMachine: false,
					globalSkills: true,
					skillEditing: true,
				},
			},
		} );
		fireEvent.click(
			await within( await findProviderRow( 'openai-provider' ) ).findByRole( 'button', {
				name: 'Connect',
			} )
		);
		expect( await screen.findByLabelText( 'OpenAI API key', { selector: 'input' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'menuitemradio', { name: 'ChatGPT plan' } )
		).not.toBeInTheDocument();
		// GitHub Copilot only signs in on its site, so the web offers nothing for it at all.
		expect( row( 'github-copilot-provider' ) ).toBeNull();
		expect( row( 'spacefast-provider' ) ).toBeNull();
		// Nor can a page reach a model server on the user's computer, or use its SSH setup.
		expect( row( 'local-llm-provider' ) ).toBeNull();
		expect( row( 'ssh-provider' ) ).toBeNull();
		fireEvent.change( searchBox(), { target: { value: 'Local LLM' } } );
		expect( screen.queryByRole( 'tab', { name: 'Local LLM' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Clear search' } ) );
		expect( screen.queryByRole( 'tab', { name: 'Agents' } ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Use WordPress Studio with your agents' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Manual MCP setup' ) ).not.toBeInTheDocument();
		const select = await screen.findByRole( 'combobox', { name: 'Default hosting provider' } );
		expect( select ).toHaveTextContent( 'WordPress.com' );
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'reveals an inline Anthropic key form and collapses after connecting', async () => {
		let hasKey = false;
		const { connector } = await setup( {
			section: 'ai',
			signedIn: false,
			overrides: {
				getAiSettings: async () => aiSettings( 'wpcom', hasKey ? [ 'anthropic' ] : [] ),
				connectProvider: async () => {
					hasKey = true;
					return aiSettings( 'wpcom', [ 'anthropic' ] );
				},
			},
		} );
		const anthropic = await findProviderRow( 'anthropic-provider' );
		const connect = await within( anthropic ).findByRole( 'button', { name: 'Connect' } );
		await waitFor( () => expect( connect ).toBeEnabled() );
		expect( screen.queryByLabelText( 'Anthropic API key' ) ).not.toBeInTheDocument();
		fireEvent.click( connect );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'API key' } ) );
		const input = await screen.findByLabelText( 'Anthropic API key', { selector: 'input' } );
		expect( input ).toHaveAttribute( 'type', 'password' );
		fireEvent.change( input, { target: { value: '  personal-key  ' } } );
		fireEvent.click(
			within( screen.getByRole( 'form', { name: 'Anthropic connection' } ) ).getByRole( 'button', {
				name: 'Save',
			} )
		);
		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenCalledWith( 'anthropic', 'api-key', {
				apiKey: '  personal-key  ',
			} )
		);
		await waitFor( () =>
			expect( screen.queryByLabelText( 'Anthropic API key' ) ).not.toBeInTheDocument()
		);
		expect(
			await within( await findProviderRow( 'anthropic-provider' ) ).findByRole( 'button', {
				name: 'Manage',
			} )
		).toBeVisible();
		expect( connector.authenticate ).not.toHaveBeenCalled();
	} );

	it( 'connects a local model server by its address alone, and shows the address on its row', async () => {
		let connected = false;
		const settings = () => {
			const current = aiSettings( 'wpcom', [ 'wpcom' ] );
			if ( connected ) {
				current.accounts[ 'local-llm' ] = {
					connected: true,
					...getProvider( 'local-llm' ).account!.describe( {
						method: 'server',
						baseUrl: 'http://localhost:11434/v1',
						models: [ { name: 'qwen3:0.6b', images: false } ],
					} ),
				};
			}
			return current;
		};
		const { connector } = await setup( {
			section: 'ai',
			overrides: {
				getAiSettings: async () => settings(),
				connectProvider: async () => {
					connected = true;
					return settings();
				},
			},
		} );
		fireEvent.change( searchBox(), { target: { value: 'Local LLM' } } );
		fireEvent.click( await screen.findByRole( 'tab', { name: 'Local LLM' } ) );
		fireEvent.click(
			await within( await findProviderRow( 'local-llm-provider' ) ).findByRole( 'button', {
				name: 'Connect',
			} )
		);
		const form = await screen.findByRole( 'form', { name: 'Local LLM connection' } );
		const save = within( form ).getByRole( 'button', { name: 'Save' } );
		expect( within( form ).getByLabelText( 'API key', { selector: 'input' } ) ).toHaveAttribute(
			'type',
			'password'
		);
		expect( save ).toBeDisabled();
		fireEvent.change( within( form ).getByLabelText( 'Server address', { selector: 'input' } ), {
			target: { value: 'localhost:11434' },
		} );
		fireEvent.click( save );

		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenCalledWith( 'local-llm', 'server', {
				address: 'localhost:11434',
			} )
		);
		expect(
			await within( await findProviderRow( 'local-llm-provider' ) ).findByText(
				'http://localhost:11434'
			)
		).toBeVisible();
	} );

	it( 'connects with the method the user picks', async () => {
		const { connector } = await setup( { section: 'ai', signedIn: false } );
		fireEvent.click(
			await within( await findProviderRow( 'anthropic-provider' ) ).findByRole( 'button', {
				name: 'Manage',
			} )
		);
		expect(
			await screen.findByRole( 'menuitemradio', { name: 'Claude subscription' } )
		).toBeChecked();
		fireEvent.click( screen.getByRole( 'menuitemradio', { name: 'Claude subscription' } ) );
		expect( await screen.findByText( 'claude setup-token' ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Copy' } ) ).toBeVisible();
		// A token that wrapped in the terminal comes with a line break and the indent.
		fireEvent.paste(
			await screen.findByLabelText( 'Claude subscription token', { selector: 'input' } ),
			{ clipboardData: { getData: () => ' sk-ant-oat01-to\n  ken \n' } }
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );

		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenCalledWith( 'anthropic', 'setup-token', {
				token: 'sk-ant-oat01-token',
			} )
		);
	} );

	it( 'preserves a rejected key for retry', async () => {
		const { connector } = await setup( { section: 'ai', signedIn: false } );
		connector.connectProvider.mockRejectedValueOnce( new Error( 'Invalid API key' ) );
		const manage = await within( await findProviderRow( 'anthropic-provider' ) ).findByRole(
			'button',
			{
				name: 'Manage',
			}
		);
		await waitFor( () => expect( manage ).toBeEnabled() );
		fireEvent.click( manage );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'API key' } ) );
		const input = await screen.findByLabelText( 'Anthropic API key', { selector: 'input' } );
		expect( input ).toHaveAttribute( 'type', 'password' );
		fireEvent.change( input, { target: { value: '  test-key  ' } } );
		const save = () =>
			within( screen.getByRole( 'form', { name: 'Anthropic connection' } ) ).getByRole( 'button', {
				name: 'Save',
			} );
		fireEvent.click( save() );
		await screen.findByText( 'Invalid API key' );
		expect( input ).toHaveValue( '  test-key  ' );
		await waitFor( () => expect( save() ).toBeEnabled() );
		fireEvent.click( save() );
		await waitFor( () => expect( connector.connectProvider ).toHaveBeenCalledTimes( 2 ) );
		expect( connector.connectProvider ).toHaveBeenLastCalledWith( 'anthropic', 'api-key', {
			apiKey: '  test-key  ',
		} );
		await waitFor( () =>
			expect( screen.queryByLabelText( 'Anthropic API key' ) ).not.toBeInTheDocument()
		);
		expect( connector.authenticate ).not.toHaveBeenCalled();
	} );

	it( 'keeps providers and external assistant setup on separate tabs in the same dialog', async () => {
		await setup( { section: 'usage' } );
		expect( await screen.findByRole( 'tab', { name: 'Usage', selected: true } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'tablist', { name: 'Intelligence sections' } )
		).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Providers' } ) );
		expect( await screen.findByRole( 'tab', { name: 'Providers', selected: true } ) ).toBeVisible();
		expect( screen.queryByText( 'Manual MCP setup' ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Agents' } ) );
		expect( await screen.findByRole( 'tab', { name: 'Agents', selected: true } ) ).toBeVisible();
		expect( screen.getAllByRole( 'dialog', { name: 'Settings' } ) ).toHaveLength( 1 );
		const manual = within( screen.getByRole( 'group', { name: 'Manual MCP setup' } ) );
		expect( manual.getByRole( 'button', { name: 'Copy install command' } ) ).toBeVisible();
		expect( manual.getByRole( 'button', { name: 'Copy MCP configuration' } ) ).toBeVisible();
	} );

	it( 'copies the install command and shared MCP configuration independently', async () => {
		const { connector } = await setup( { section: 'mcp' } );
		const install = await screen.findByRole( 'button', { name: 'Copy install command' } );
		const configuration = screen.getByRole( 'button', { name: 'Copy MCP configuration' } );
		fireEvent.click( install );
		await waitFor( () =>
			expect( connector.copyText ).toHaveBeenCalledWith( 'npm install -g wp-studio' )
		);
		fireEvent.click( configuration );
		await waitFor( () =>
			expect( connector.copyText ).toHaveBeenCalledWith(
				expect.stringContaining( 'wordpress-studio' )
			)
		);
		await waitFor( () =>
			expect( within( configuration.parentElement! ).getByRole( 'status' ) ).toHaveTextContent(
				'Copied'
			)
		);
	} );

	it( 'reports a failed copy instead of showing copied feedback', async () => {
		const { connector } = await setup( { section: 'mcp' } );
		connector.copyText.mockRejectedValueOnce( new Error( 'Clipboard unavailable' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Copy MCP configuration' } ) );
		await waitFor( () =>
			expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
				title: 'Could not copy',
				description: 'Clipboard unavailable',
			} )
		);
		expect( screen.queryByText( 'Copied' ) ).not.toBeInTheDocument();
	} );
	it.each( [ undefined, false, true ] )(
		'persists the Batch notes interface setting from %s',
		async ( value ) => {
			const { connector } = await setup( { preferences: { batchAnnotations: value } } );
			const control = await screen.findByRole( 'switch', { name: 'Send annotations together' } );
			if ( value ?? true ) expect( control ).toBeChecked();
			else expect( control ).not.toBeChecked();
			fireEvent.click( control );
			await waitFor( () =>
				expect( connector.setUserPreferences ).toHaveBeenCalledWith(
					{ batchAnnotations: ! ( value ?? true ) },
					undefined
				)
			);
		}
	);
} );
