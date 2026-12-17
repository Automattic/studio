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

it( 'describes both site confirmation choices and saves the default', async () => {
	const { connector } = await setup();
	const group = await screen.findByRole( 'group', { name: 'Chat' } );
	const select = await within( group ).findByRole( 'combobox', {
		name: 'Confirming changes',
	} );
	expect( select ).toHaveTextContent( 'Ask for approval' );
	expect( select ).toHaveAccessibleDescription(
		'Controls when WordPress Studio asks for approval.'
	);
	fireEvent.click( select );
	const ask = await screen.findByRole( 'option', { name: 'Ask for approval' } );
	expect( ask ).toHaveAccessibleDescription( /major changes to a live site/ );
	const approve = screen.getByRole( 'option', { name: 'Approve for me' } );
	expect( approve ).toHaveAccessibleDescription(
		'Only ask for actions detected as potentially unsafe.'
	);
	fireEvent.pointerDown( approve, { pointerType: 'mouse' } );
	fireEvent.click( approve );
	await waitFor( async () =>
		expect( ( await connector.getUserPreferences() ).agentAutoMode ).toBe( true )
	);
	expect( select ).toHaveTextContent( 'Approve for me' );
} );

const row = ( id: string ) =>
	document.querySelector< HTMLElement >( `[data-setting-id="${ id }"]` )!;
const accountButton = () => screen.findByRole( 'button', { name: 'Log in or create account' } );
const searchBox = () => screen.getByRole( 'combobox', { name: 'Search settings' } );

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
		{ sidebarSiteSort: 'type' as const },
		{ sidebarGroupOrder: [ 'pinned', 'recent', 'sites' ] },
		{ sidebarChatSort: 'manual' as const },
	] )( 'enables interface reset for changed preferences: %j', async ( preferences ) => {
		await setup( { preferences } );
		expect( await screen.findByRole( 'button', { name: 'Reset interface' } ) ).toBeEnabled();
	} );

	it( 'restores sidebar sorting without removing pins or saved chat order', async () => {
		const sidebarPins = [ 'site:one' ];
		const sidebarChatOrder = { one: [ 'chat-one', 'chat-two' ] };
		const sidebarSiteOrder = [ 'one', 'wpcom:32' ];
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
				sidebarSiteOrder,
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
				sidebarSiteOrder,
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
				sidebarSections: [
					{
						id: 'clients',
						name: 'Clients',
						siteIds: [ 'one' ],
						siteSort: 'domain',
						chatSort: 'manual',
					},
				],
			},
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset interface' } ) );
		await waitFor( () => expect( reset ).toHaveBeenCalledOnce() );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Reset interface' } ) ).toBeDisabled()
		);
		expect( connector.setUserPreferences ).toHaveBeenCalledExactlyOnceWith(
			{
				...INTERFACE_PREFERENCE_DEFAULTS,
				sidebarGroupOrder: [],
				sidebarSectionChange: { type: 'resetSorts' },
			},
			undefined
		);
		expect( connector.state.preferences.previewToolbar ).toEqual( [ 'annotate' ] );
		expect( connector.state.preferences.sidebarSections ).toEqual( [
			{
				id: 'clients',
				name: 'Clients',
				siteIds: [ 'one' ],
				siteSort: 'manual',
				chatSort: 'updated',
			},
		] );
		expect(
			screen.getByRole( 'switch', { name: 'Hide WordPress admin bar by default' } )
		).not.toBeChecked();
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

	it( 'opens the WordPress.com account page directly from General', async () => {
		const { connector } = await setup( { signedIn: false } );
		fireEvent.click( await accountButton() );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				true,
				'settings',
				expect.objectContaining( { placement: 'settings_account', account_choice: 'browser' } )
			)
		);
		const account = await screen.findByRole( 'group', { name: 'Account' } );
		expect( within( account ).getByText( TEST_USER.displayName ) ).toBeVisible();
		expect( within( account ).getByText( TEST_USER.email ) ).toBeVisible();
		expect( within( account ).getByRole( 'button', { name: 'Log out' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'dialog', { name: 'Do more with WordPress' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the signed-in account avatar alongside the account name', async () => {
		await setup();
		const account = await screen.findByRole( 'group', { name: 'Account' } );
		expect( within( account ).getByText( TEST_USER.displayName ) ).toBeVisible();
		await waitFor( () =>
			expect( account.querySelector( 'img' ) ).toHaveAttribute(
				'src',
				expect.stringContaining( 'https://www.gravatar.com/avatar/' )
			)
		);
	} );

	it( 'can retry authentication from General', async () => {
		const { connector } = await setup( { signedIn: false } );
		connector.authenticate.mockRejectedValueOnce( new Error( 'Connection failed' ) );
		const login = await accountButton();
		fireEvent.click( login );
		expect( await screen.findByText( 'Connection failed' ) ).toBeVisible();
		fireEvent.click( login );
		expect( await screen.findByRole( 'button', { name: 'Log out' } ) ).toBeVisible();
	} );

	it( 'confirms logout, allows retry, and returns to the logged-out row', async () => {
		const { connector } = await setup();
		const logout = await screen.findByRole( 'button', { name: 'Log out' } );
		const confirm = async () => {
			fireEvent.click( logout );
			return within(
				await screen.findByRole( 'alertdialog', { name: 'Log out of WordPress.com?' } )
			);
		};
		let dialog = await confirm();
		fireEvent.click( dialog.getByRole( 'button', { name: 'Cancel' } ) );
		expect( connector.logout ).not.toHaveBeenCalled();
		connector.logout.mockRejectedValueOnce( new Error( 'Try again' ) );
		dialog = await confirm();
		fireEvent.click( dialog.getByRole( 'button', { name: 'Log out' } ) );
		expect( await dialog.findByText( 'Try again' ) ).toBeVisible();
		fireEvent.click( dialog.getByRole( 'button', { name: 'Log out' } ) );
		expect(
			await screen.findByRole( 'button', { name: 'Log in or create account' } )
		).toBeVisible();
		expect( connector.logout ).toHaveBeenCalledTimes( 2 );
	} );

	it.each( [
		[ 'Manage account', 'https://my.wordpress.com/me/account' ],
		[ 'Manage sites', 'https://my.wordpress.com/sites' ],
	] )( 'opens %s from the account menu', async ( label, url ) => {
		const { connector } = await setup();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'WordPress.com account actions' } )
		);
		fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( url );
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
			screen.queryByRole( 'switch', { name: 'Enable the CLI in your terminal' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the CLI toggle on desktop', async () => {
		const { connector } = await setup();
		const toggle = await screen.findByRole( 'switch', {
			name: 'Enable the CLI in your terminal',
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

	it( 'shows the System heading when logged out', async () => {
		await setup( { signedIn: false } );
		expect( await screen.findByRole( 'group', { name: 'System' } ) ).toBeVisible();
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
		const usage = await screen.findByRole( 'group', { name: 'Preview links' } );
		expect( await within( usage ).findByText( '8 of 10 active preview sites' ) ).toBeVisible();
		expect( within( usage ).getByRole( 'button', { name: 'Preview site actions' } ) ).toBeEnabled();
		expect( screen.queryByText( '2 of 10 preview sites used' ) ).not.toBeInTheDocument();
	} );

	it( 'opens the WordPress.com account page from Previews settings', async () => {
		const { connector } = await setup( { section: 'sharing', signedIn: false } );
		expect( await screen.findByRole( 'tab', { name: 'Previews' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		expect( await screen.findByRole( 'heading', { name: 'Share your WordPress' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				true,
				'previews_tab',
				expect.objectContaining( { placement: 'settings_sharing', account_choice: 'browser' } )
			)
		);
	} );

	it( 'explains unavailable authentication while offline', async () => {
		const online = vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		try {
			await setup( { signedIn: false } );
			expect( await accountButton() ).toBeDisabled();
			expect(
				screen.getByText( 'Connect to the internet to log in or create an account.' )
			).toBeVisible();
		} finally {
			online.mockRestore();
		}
	} );

	it( 'offers auto-detection, the installed editors and a saved editor that is gone', async () => {
		const { connector } = await setup( { preferences: { editor: 'cursor' } } );
		fireEvent.click( await screen.findByRole( 'combobox', { name: 'Code editor' } ) );
		const options = await screen.findAllByRole( 'option' );
		expect( options.map( ( option ) => option.textContent ) ).toEqual( [
			'Auto-detect',
			supportedEditorConfig.cursor.label(),
			supportedEditorConfig.vscode.label(),
		] );
		fireEvent.pointerDown( options[ 0 ], { pointerType: 'mouse' } );
		fireEvent.click( options[ 0 ] );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith( { editor: null }, undefined )
		);
	} );

	it( 'stores the default delivery choice separately from permissions', async () => {
		const { connector } = await setup();
		const chat = await screen.findByRole( 'group', { name: 'Chat' } );
		expect(
			within( chat ).getByRole( 'combobox', { name: 'While the agent is working' } )
		).toHaveTextContent( 'Queue' );
		expect(
			within( chat ).getByRole( 'switch', { name: 'Send annotations together' } )
		).toBeVisible();
		await choose( 'While the agent is working', 'Steer' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ followUpBehavior: 'steer' },
				undefined
			)
		);
	} );
	it( 'enables annotation batching from chat settings', async () => {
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
		const reset = await screen.findByRole( 'button', { name: 'Reset appearance' } );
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
			expect( await screen.findByRole( 'button', { name: 'Reset appearance' } ) ).toBeEnabled();
		}
	);

	it( 'resets colors and the theme', async () => {
		const { connector } = await setup( {
			section: 'appearance',
			preferences: { colorScheme: 'dark', tintIntensity: 40 },
		} );
		expect( screen.queryByRole( 'button', { name: 'Done' } ) ).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Reset appearance' } ) );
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
		fireEvent.click( screen.getByRole( 'option', { name: 'Interface theme' } ) );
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
		expect( screen.getByRole( 'option', { name: 'Interface theme' } ) ).toBeVisible();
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
			'Models',
			'Agents',
			'Hosting',
			'Usage',
			'Previews',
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
			expect( directoryRow.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
			expect( directoryRow.getByText( '/sites' ) ).toBeVisible();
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
	const selectProviderSection = async ( name: string ) => {
		fireEvent.click( await screen.findByRole( 'tab', { name } ) );
		await screen.findByRole( 'tab', { name, selected: true } );
	};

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
				name: 'Anthropic actions',
			} )
		);
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Disconnect' } ) );
		await waitFor( () =>
			expect( connector.disconnectProvider ).toHaveBeenCalledWith( 'anthropic' )
		);
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
	} );

	it( 'hides pin controls when the server cannot save pinned models', async () => {
		await setup( { section: 'ai', preferences: { pinnedModels: undefined } } );
		const models = await findProviderRow( 'wpcom-models' );
		expect( within( models ).getByText( 'Fast' ) ).toBeVisible();
		expect( within( models ).queryByRole( 'button', { name: /pin/i } ) ).not.toBeInTheDocument();
	} );

	it( 'reorders a pinned model through its move menu', async () => {
		const { connector } = await setup( {
			section: 'providers',
			preferences: { pinnedModels: [ 'wpcom:fast', 'wpcom:balanced', 'wpcom:strong' ] },
		} );
		const pinned = within( await screen.findByRole( 'group', { name: 'Pinned' } ) );
		fireEvent.click( pinned.getByRole( 'button', { name: 'Move Fast' } ) );
		expect( await screen.findByRole( 'menuitem', { name: 'Move up' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Move down' } ) );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ pinnedModelChange: { order: [ 'wpcom:balanced', 'wpcom:fast', 'wpcom:strong' ] } },
				undefined
			)
		);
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
		const pin = await within( models ).findByRole( 'button', { name: 'Pin Acme: Model' } );
		fireEvent.click( pin );
		const pinnedModels = await screen.findByRole( 'group', { name: 'Pinned' } );
		expect( within( pinnedModels ).getByText( acme.label ) ).toBeVisible();
		await waitFor( () => expect( pin ).toHaveAccessibleName( 'Unpin Acme: Model' ) );
		fireEvent.click( within( pinnedModels ).getByRole( 'button', { name: 'Unpin Acme: Model' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'group', { name: 'Pinned' } ) ).not.toBeInTheDocument()
		);
		expect( pin ).toHaveAccessibleName( 'Pin Acme: Model' );
		expect( within( models ).getByRole( 'switch', { name: 'Acme: Model' } ) ).toBeChecked();
		fireEvent.click( await within( models ).findByRole( 'switch', { name: 'Acme: Model' } ) );
		await waitFor( () =>
			expect( connector.selectProviderModels ).toHaveBeenCalledWith( 'openrouter', [ sonnet ] )
		);
	} );

	it( 'keeps model switches disabled while pinning a model enables it', async () => {
		const models = [ 'First', 'Second', 'Third' ].map( ( label ) => ( {
			id: `openrouter/example/${ label.toLowerCase() }` as const,
			label,
			supportsImages: true,
			recommended: true,
		} ) );
		const [ first, second, third ] = models;
		const settings = aiSettings( 'openrouter', [ 'openrouter' ] );
		settings.accounts.openrouter = { connected: true, method: 'api-key', models: [ first ] };
		const enabled = deferred< typeof settings >();
		const { connector } = await setup( {
			section: 'providers',
			overrides: {
				getAiSettings: async () => settings,
				listProviderModels: async () => models,
				selectProviderModels: async () => enabled.promise,
			},
		} );
		const group = within( await findProviderRow( 'openrouter-models' ) );
		const pin = await group.findByRole( 'button', { name: 'Pin Second' } );
		await waitFor( () => expect( pin ).toBeEnabled() );
		fireEvent.click( pin );
		const thirdSwitch = group.getByRole( 'switch', { name: 'Third' } );
		await waitFor( () => expect( thirdSwitch ).toHaveAttribute( 'aria-disabled', 'true' ) );
		expect( connector.selectProviderModels ).toHaveBeenCalledWith( 'openrouter', [
			first,
			second,
		] );
		await act( async () =>
			enabled.resolve( {
				...settings,
				accounts: {
					...settings.accounts,
					openrouter: { connected: true, method: 'api-key', models: [ first, second ] },
				},
			} )
		);
		await waitFor( () => expect( thirdSwitch ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
		fireEvent.click( thirdSwitch );
		await waitFor( () =>
			expect( connector.selectProviderModels ).toHaveBeenLastCalledWith( 'openrouter', [
				first,
				second,
				third,
			] )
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

		await within( await findProviderRow( 'openrouter-models' ) ).findByRole( 'switch', {
			name: 'Acme: Model',
		} );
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
		const toggle = await screen.findByRole( 'switch', { name: 'Use custom instructions' } );
		await waitFor( () => expect( toggle ).toBeEnabled() );
		fireEvent.click( toggle );
		await waitFor( () => expect( toggle ).not.toBeChecked() );
		expect( connector.setAgentInstructionsEnabled ).toHaveBeenCalledWith( false );
		expect( connector.saveAgentInstructions ).not.toHaveBeenCalled();
		expect(
			await screen.findByRole( 'textbox', { name: 'Instructions for new chats' } )
		).toHaveValue( 'Original instructions' );
		fireEvent.click( toggle );
		await waitFor( () => expect( toggle ).toBeChecked() );
		expect( connector.setAgentInstructionsEnabled ).toHaveBeenLastCalledWith( true );
	} );

	it( 'links the global instruction guidance to the assistant documentation', async () => {
		const { connector } = await setup( { section: 'instructions' } );
		await screen.findByRole( 'textbox', { name: 'Instructions for new chats' } );
		const links = screen
			.getAllByRole( 'button', { name: 'Learn more' } )
			.filter( ( link ) => ! link.closest( 'form' ) );
		expect( links ).toHaveLength( 1 );
		fireEvent.click( links[ 0 ] );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://wordpress.studio/docs/studio-code/'
		);
		expect(
			screen.getByText( 'Apply your guidance to new chats across all sites.' )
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
				name: 'Log in or create account',
			}
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		expect( screen.getByRole( 'tab', { name: 'Models', selected: true } ) ).toBeVisible();
		expect( screen.queryByRole( 'tab', { name: 'Usage' } ) ).not.toBeInTheDocument();
		fireEvent.change( searchBox(), { target: { value: 'balance' } } );
		expect( screen.getByText( 'No settings found.' ) ).toBeVisible();
		fireEvent.keyDown( searchBox(), { key: 'Escape' } );
		fireEvent.click( connect );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledWith(
				true,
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
		expect( await screen.findByRole( 'tab', { name: 'Models', selected: true } ) ).toBeVisible();
		expect( screen.queryByRole( 'tab', { name: 'Usage' } ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the account action available without a spinner while WordPress.com OAuth is pending', async () => {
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
			{ name: 'Log in or create account' }
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		fireEvent.click( connect );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledOnce() );
		expect( connect ).not.toHaveAttribute( 'aria-busy', 'true' );
		expect( connect ).toBeEnabled();
		fireEvent.click( connect );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 2 ) );
		await act( async () => finishLogin() );
		await waitFor( () => expect( connect ).toBeEnabled() );
	} );

	it( 'links to provider help once per section', async () => {
		const { connector } = await setup( { section: 'providers', signedIn: false } );
		const ai = await screen.findByRole( 'tabpanel', { name: 'Models' } );
		fireEvent.click(
			within( within( ai ).getByText( 'Connect a provider to use its models in chat.' ) ).getByRole(
				'button',
				{ name: 'Learn more' }
			)
		);
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://wordpress.studio/docs/studio-code/#ai-providers'
		);
		await selectProviderSection( 'Hosting' );
		const hosting = await screen.findByRole( 'tabpanel', { name: 'Hosting' } );
		fireEvent.click(
			within(
				within( hosting ).getByText( 'Choose where to publish or share previews.' )
			).getByRole( 'button', { name: 'Learn more' } )
		);
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://wordpress.studio/docs/sync/#hosting-providers'
		);
	} );

	it( 'turns WordPress.com tiers off without disabling the last enabled tier', async () => {
		const catalog = [
			{ id: 'fast', label: 'Fast', supportsImages: false, recommended: true },
			{ id: 'balanced', label: 'Balanced', supportsImages: true, recommended: true },
		] as const;
		const settings = aiSettings( 'wpcom', [ 'wpcom' ] );
		settings.accounts.wpcom = { connected: true, method: 'sign-in', models: [ ...catalog ] };
		const { connector, user } = await setup( {
			section: 'ai',
			overrides: {
				getAiSettings: async () => settings,
				listProviderModels: async () => [ ...catalog ],
				selectProviderModels: async ( _, models ) => ( {
					...settings,
					accounts: { ...settings.accounts, wpcom: { connected: true, method: 'sign-in', models } },
				} ),
			},
		} );
		const models = within( await screen.findByRole( 'group', { name: 'WordPress.com models' } ) );
		const balanced = models.getByRole( 'switch', { name: 'Balanced' } );
		await waitFor( () => expect( balanced ).toBeEnabled() );
		await user.click( balanced );
		expect( connector.selectProviderModels ).toHaveBeenCalledWith( 'wpcom', [ catalog[ 0 ] ] );
		await waitFor( () =>
			expect( models.getByRole( 'switch', { name: 'Fast' } ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			)
		);
		expect( balanced ).not.toBeChecked();
	} );

	it( 'marks the WordPress.com tiers the account has no credits for', async () => {
		const catalog = [
			{ id: 'fast', label: 'Fast', supportsImages: false, recommended: true },
			{ id: 'balanced', label: 'Balanced', supportsImages: true, recommended: true },
		] as const;
		const settings = aiSettings( 'wpcom', [ 'wpcom' ] );
		settings.accounts.wpcom = { connected: true, method: 'sign-in', models: [ ...catalog ] };
		await setup( {
			section: 'ai',
			overrides: {
				getAiSettings: async () => settings,
				listProviderModels: async () => [ ...catalog ],
				getStudioAssistantQuota: async () =>
					( { costCap: 100, costUsage: 0, purchasedRemaining: 0 } ) as never,
			},
		} );
		const models = within( await screen.findByRole( 'group', { name: 'WordPress.com models' } ) );
		await waitFor( () =>
			expect( models.getByRole( 'switch', { name: 'Balanced' } ) ).toBeEnabled()
		);
		expect( models.getAllByRole( 'img', { name: 'Needs credits' } ) ).toHaveLength( 1 );
		expect( models.getByText( 'Balanced' ) ).toContainElement(
			models.getByRole( 'img', { name: 'Needs credits' } )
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
				name: 'Log in or create account',
			}
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		fireEvent.click( connect );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledWith(
				true,
				'settings',
				expect.any( Object )
			)
		);
		connector.state.user = TEST_USER;
		act( () => connector.emit( 'onAuthStateChanged' ) );
		await waitFor( () => expect( connector.setAiProvider ).toHaveBeenCalledWith( 'wpcom' ) );
		const manage = await within( providerRow( 'wpcom-provider' ) ).findByRole( 'button', {
			name: 'View usage',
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
				name: 'Log in or create account',
			}
		);
		await waitFor( () => expect( connect ).toBeEnabled() );
		fireEvent.click( connect );
		await screen.findByText( 'Unable to connect' );
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
		expect( connect ).toBeEnabled();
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
		await selectProviderSection( 'Hosting' );
		const connections = await screen.findByRole( 'group', { name: 'Connected' } );
		const order = () =>
			Array.from( connections.querySelectorAll( '[data-setting-id]' ), ( row ) =>
				row.getAttribute( 'data-setting-id' )
			);
		await waitFor( () => expect( order() ).toEqual( [ 'wpcom-hosting', 'spacefast-provider' ] ) );
		expect(
			within( screen.getByRole( 'group', { name: 'Available' } ) ).getByRole( 'group', {
				name: 'SSH',
			} )
		).toBeVisible();
		expect(
			screen.getByRole( 'combobox', { name: 'Default hosting provider' } )
		).toHaveTextContent( 'WordPress.com' );
		await choose( 'Default hosting provider', 'Spacefast' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ defaultHostingProvider: 'spacefast' },
				undefined
			)
		);
		await waitFor( () => expect( order() ).toEqual( [ 'spacefast-provider', 'wpcom-hosting' ] ) );
		await selectProviderSection( 'Models' );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Chat provider' } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Anthropic' } ) );
		await waitFor( () => expect( connector.setAiProvider ).toHaveBeenCalledWith( 'anthropic' ) );
		await selectProviderSection( 'Hosting' );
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

	it( 'links to SSH setup and offers SSH as the default hosting provider', async () => {
		const { connector } = await setup( { section: 'providers' } );
		await selectProviderSection( 'Hosting' );
		const ssh = await findProviderRow( 'ssh-provider' );
		expect( within( ssh ).getByText( 'Beta' ) ).toBeInTheDocument();
		fireEvent.click( within( ssh ).getByRole( 'button', { name: 'Learn more about SSH' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://wordpress.studio/docs/sync/#publish-and-pull-over-ssh'
		);
		expect( within( ssh ).queryByRole( 'button', { name: /connect/i } ) ).not.toBeInTheDocument();
		await choose( 'Default hosting provider', 'SSH' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ defaultHostingProvider: 'ssh' },
				undefined
			)
		);
	} );

	it( 'shows model defaults after connecting the first provider with models', async () => {
		await setup( {
			section: 'providers',
			signedIn: false,
			overrides: { getAiSettings: async () => aiSettings() },
		} );
		const available = await screen.findByRole( 'group', { name: 'Available model providers' } );
		const anthropic = await within( available ).findByRole( 'group', { name: 'Anthropic' } );
		expect( screen.queryByRole( 'group', { name: 'Defaults' } ) ).not.toBeInTheDocument();
		fireEvent.click( within( anthropic ).getByRole( 'button', { name: 'Connect' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Use an API key' } ) );
		const connection = await screen.findByRole( 'dialog', { name: 'Anthropic API key' } );
		fireEvent.change(
			within( connection ).getByLabelText( 'Anthropic API key', { selector: 'input' } ),
			{
				target: { value: 'test-key' },
			}
		);
		fireEvent.click( within( connection ).getByRole( 'button', { name: 'Connect' } ) );
		const defaults = await screen.findByRole( 'group', { name: 'Defaults' } );
		expect( within( defaults ).getByRole( 'button', { name: 'Chat provider' } ) ).toHaveTextContent(
			'Anthropic'
		);
	} );

	it( 'hides model defaults when a connected provider offers no models', async () => {
		await setup( {
			section: 'providers',
			signedIn: false,
			overrides: { getAiSettings: async () => aiSettings( 'local-llm', [ 'local-llm' ] ) },
		} );
		expect( await screen.findByRole( 'group', { name: 'Connected' } ) ).toBeVisible();
		expect( screen.queryByRole( 'group', { name: 'Defaults' } ) ).not.toBeInTheDocument();
	} );

	it( 'selects the connected host that creates sites over a stale choice', async () => {
		const { connector } = await setup( {
			section: 'providers',
			signedIn: false,
			preferences: { defaultHostingProvider: 'spacefast' },
			overrides: { getAiSettings: async () => aiSettings( 'wpcom', [] ) },
		} );
		await selectProviderSection( 'Hosting' );
		const hosting = screen.getByRole( 'combobox', { name: 'Default hosting provider' } );
		// SSH needs no account, but only connects sites the user already has: it isn't implied.
		await waitFor( () => {
			expect( hosting ).toHaveTextContent( 'Choose a provider' );
		} );
		expect( hosting ).toBeEnabled();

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
		const images = await screen.findByRole( 'combobox', {
			name: 'Image generation provider',
		} );
		await waitFor( () => expect( images ).toHaveTextContent( 'Auto' ) );

		await choose( 'Image generation provider', 'Google Gemini' );
		await waitFor( () => expect( images ).toHaveTextContent( 'Google Gemini' ) );
		expect( screen.queryByRole( 'option', { name: 'Anthropic' } ) ).not.toBeInTheDocument();
		await choose( 'Image generation provider', 'Auto' );
		await waitFor( () => expect( images ).toHaveTextContent( 'Auto' ) );
		expect( vi.mocked( connector.setImageProvider ).mock.calls ).toEqual( [
			[ 'gemini' ],
			[ null ],
		] );
	} );

	it( 'uses the only connected AI provider as the default', async () => {
		const { connector } = await setup( { section: 'providers', signedIn: false } );
		const select = await screen.findByRole( 'button', { name: 'Chat provider' } );
		expect( select ).toHaveTextContent( 'Anthropic' );
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
	} );

	it( 'shares WordPress.com sign-in across both rows without switching AI from hosting', async () => {
		const { connector } = await setup( {
			section: 'providers',
			signedIn: false,
			overrides: { authenticate: async () => {} },
		} );
		await selectProviderSection( 'Hosting' );
		const hosting = await findProviderRow( 'wpcom-hosting' );
		const login = within( hosting ).getByRole( 'button', { name: 'Log in to WordPress.com' } );
		await waitFor( () => expect( login ).toBeEnabled() );
		fireEvent.click( login );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledWith( false, 'settings' )
		);
		connector.state.user = TEST_USER;
		act( () => connector.emit( 'onAuthStateChanged' ) );
		expect(
			await within( await screen.findByRole( 'group', { name: 'Connected' } ) ).findByRole(
				'group',
				{ name: 'WordPress.com' }
			)
		).toBeVisible();
		const connectedHosting = await findProviderRow( 'wpcom-hosting' );
		const actions = within( connectedHosting ).getByRole( 'button', {
			name: 'WordPress.com hosting actions',
		} );
		fireEvent.click( actions );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Manage sites' } ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://my.wordpress.com/sites'
		);
		fireEvent.click( actions );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Find a domain' } ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://wordpress.com/domains/'
		);
		await selectProviderSection( 'Models' );
		expect( screen.getByRole( 'group', { name: 'Connected' } ) ).toContainElement(
			providerRow( 'wpcom-provider' )
		);
		expect(
			within( providerRow( 'wpcom-provider' ) ).queryByText( /Sign in to get/ )
		).not.toBeInTheDocument();
		expect( connector.setAiProvider ).not.toHaveBeenCalled();
	} );

	it( 'opens a direct link to a hosting connection and focuses its action', async () => {
		await setup( { section: 'providers&settingsFocus=spacefast-provider' } );
		await waitFor( () =>
			expect( screen.getByRole( 'tab', { name: 'Hosting', selected: true } ) ).toBeVisible()
		);
		const row = await findProviderRow( 'spacefast-provider' );
		await waitFor( () =>
			expect( within( row ).getByRole( 'button', { name: 'Connect' } ) ).toHaveFocus()
		);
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
			await within( await findProviderRow( 'chatgpt-provider' ) ).findByRole( 'button', {
				name: 'Sign in with ChatGPT',
			} )
		);
		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenCalledWith( 'openai', 'chatgpt', {
				state: 'state-1',
			} )
		);
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://auth.example.test/sign-in' );
	} );

	it.each( [
		[ 'gemini', 'Gemini API key', false ],
		[ 'meta', 'Meta API key', false ],
		[ 'openrouter', 'OpenRouter API key', true ],
		[ 'xai', 'xAI API key', false ],
	] as const )( 'connects %s using its API key', async ( id, label, choose ) => {
		const { connector } = await setup( { section: 'ai' } );
		connector.connectProvider.mockResolvedValue( aiSettings( 'wpcom', [ id ] ) );
		const row = within( await findProviderRow( id + '-provider' ) );
		fireEvent.click( row.getByRole( 'button', { name: 'Learn more' } ) );
		const helpUrl = connector.openExternalUrl.mock.calls.at( -1 )?.[ 0 ];
		expect( helpUrl ).toBeTruthy();
		connector.openExternalUrl.mockClear();
		fireEvent.click( row.getByRole( 'button', { name: 'Connect' } ) );
		if ( choose )
			fireEvent.click( await screen.findByRole( 'button', { name: 'Use an API key' } ) );
		const dialog = await screen.findByRole( 'dialog', {
			name: id === 'gemini' ? 'Google Gemini API key' : id === 'openrouter' ? 'API key' : label,
		} );
		if ( id !== 'openrouter' ) {
			expect( dialog ).toHaveAccessibleDescription(
				expect.stringContaining( 'then paste it below.' )
			);
		}
		const help = within( dialog ).getByRole( 'button', { name: 'Learn more' } );
		expect( help ).toHaveAttribute( 'data-variant', 'outline' );
		fireEvent.click( help );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( helpUrl );
		expect( dialog ).toBeVisible();
		const input = within( dialog ).getByLabelText( label );
		expect( input ).toHaveAttribute( 'type', 'password' );
		fireEvent.change( input, { target: { value: 'test-key' } } );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Connect' } ) );
		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenCalledWith( id, 'api-key', {
				apiKey: 'test-key',
			} )
		);
		await waitFor( () =>
			expect( getVisibleToasts() ).toContainEqual(
				expect.objectContaining( {
					id: `provider-connected-${ id }`,
					intent: 'success',
					durationMs: 0,
				} )
			)
		);
	} );
	it.each( [
		[ 'github-copilot', 'github', undefined ],
		[ 'xai', 'grok', undefined ],
		[ 'openrouter', 'sign-in', 'Sign in with OpenRouter' ],
	] as const )( 'starts the registered browser sign-in for %s', async ( id, method, choice ) => {
		const { connector } = await setup( { section: 'ai' } );
		connector.connectProvider.mockImplementation( () => new Promise( () => {} ) );
		fireEvent.click(
			within(
				await findProviderRow( id === 'xai' ? 'grok-provider' : id + '-provider' )
			).getByRole( 'button', { name: id === 'xai' ? 'Sign in with Grok Build' : 'Connect' } )
		);
		if ( choice ) fireEvent.click( await screen.findByRole( 'button', { name: choice } ) );
		await waitFor( () =>
			expect( connector.startProviderConnect ).toHaveBeenCalledWith( id, method )
		);
		const continueButton = await screen.findByRole( 'button', {
			name: id === 'github-copilot' ? 'Continue on GitHub' : /^Continue to /,
		} );
		await waitFor( () => expect( continueButton ).toBeEnabled() );
		fireEvent.click( continueButton );
		await waitFor( () =>
			expect(
				connector.connectProvider.mock.calls.some(
					( [ provider, picked ] ) => provider === id && picked === method
				)
			).toBe( true )
		);
	} );
	it( 'keeps Settings open during ChatGPT sign-in and lets you cancel to use an API key', async () => {
		const { connector } = await setup( { section: 'ai' } );
		connector.connectProvider.mockImplementation( async ( _provider, method ) =>
			method === 'chatgpt' ? new Promise( () => {} ) : aiSettings( 'wpcom', [ 'openai' ] )
		);
		const chatgpt = await findProviderRow( 'chatgpt-provider' );
		fireEvent.click( within( chatgpt ).getByRole( 'button', { name: 'Sign in with ChatGPT' } ) );
		await within( chatgpt ).findByRole( 'button', { name: 'Retry' } );
		expect( screen.getByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'dialog', { name: 'Connect to ChatGPT' } )
		).not.toBeInTheDocument();
		fireEvent.click( within( chatgpt ).getByRole( 'button', { name: 'Cancel' } ) );
		fireEvent.click(
			within( await findProviderRow( 'openai-provider' ) ).getByRole( 'button', {
				name: 'Connect',
			} )
		);
		fireEvent.change( await screen.findByLabelText( 'OpenAI API key', { selector: 'input' } ), {
			target: { value: 'sk-proj-key' },
		} );
		fireEvent.click(
			within( screen.getByRole( 'dialog', { name: 'OpenAI API key' } ) ).getByRole( 'button', {
				name: 'Connect',
			} )
		);

		await waitFor( () =>
			expect( connector.connectProvider ).toHaveBeenLastCalledWith( 'openai', 'api-key', {
				apiKey: 'sk-proj-key',
			} )
		);
	} );

	it( 'warns before ChatGPT sign-in replaces a saved OpenAI API key', async () => {
		const saved = aiSettings( 'wpcom', [ 'openai' ] );
		saved.accounts.openai = { connected: true, method: 'api-key', summary: 'test' };
		const { connector } = await setup( {
			section: 'ai',
			overrides: { getAiSettings: async () => saved },
		} );
		const row = await findProviderRow( 'chatgpt-provider' );
		fireEvent.click( within( row ).getByRole( 'button', { name: 'Sign in with ChatGPT' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Connect to ChatGPT' } );
		expect( dialog ).toHaveTextContent( 'Signing in replaces the connected OpenAI API key.' );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'dialog', { name: 'Settings', hidden: true } ) ).toBeVisible();
	} );

	it( 'keeps saved sign-in connections manageable on API-key-only hosts', async () => {
		const saved = aiSettings( 'wpcom', [ 'openai', 'xai' ] );
		saved.accounts.openai = { connected: true, method: 'chatgpt' };
		saved.accounts.xai = { connected: true, method: 'grok' };
		await setup( {
			section: 'ai',
			overrides: {
				getAiSettings: async () => saved,
				capabilities: {
					nativeFolderPicker: false,
					annotatePreview: false,
					studioLogs: false,
					loopbackSignIn: false,
					remoteChats: false,
					localMachine: true,
					globalSkills: true,
					skillEditing: true,
				},
			},
		} );
		const chatgpt = await findProviderRow( 'chatgpt-provider' );
		const grok = await findProviderRow( 'grok-provider' );
		expect( within( grok ).getByRole( 'button', { name: 'Grok Build actions' } ) ).toBeVisible();
		fireEvent.click( within( chatgpt ).getByRole( 'button', { name: 'ChatGPT actions' } ) );
		expect( await screen.findByRole( 'menuitem', { name: 'Disconnect' } ) ).toBeVisible();
		expect( screen.queryByRole( 'menuitem', { name: /sign in/i } ) ).not.toBeInTheDocument();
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
					localMachine: true,
					globalSkills: true,
					skillEditing: true,
					remoteChats: true,
				},
			},
		} );
		fireEvent.click(
			await within( await findProviderRow( 'openai-provider' ) ).findByRole( 'button', {
				name: 'Connect',
			} )
		);
		expect( await screen.findByLabelText( 'OpenAI API key', { selector: 'input' } ) ).toBeVisible();
		expect( screen.queryByRole( 'group', { name: 'ChatGPT' } ) ).not.toBeInTheDocument();
		fireEvent.click(
			within( screen.getByRole( 'dialog', { name: 'OpenAI API key' } ) ).getByRole( 'button', {
				name: 'Cancel',
			} )
		);
		// GitHub Copilot only signs in on its site, so the web offers nothing for it at all.
		expect( row( 'github-copilot-provider' ) ).toBeNull();

		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'hides local integrations and hosting settings on hosted web', async () => {
		const { connector } = await setup( {
			section: 'ai',
			overrides: {
				capabilities: { localMachine: false, loopbackSignIn: false } as Connector[ 'capabilities' ],
			},
		} );
		await findProviderRow( 'wpcom-models' );
		expect( row( 'local-llm-provider' ) ).toBeNull();
		expect( screen.queryByRole( 'tab', { name: 'Hosting' } ) ).not.toBeInTheDocument();
		expect( row( 'spacefast-provider' ) ).toBeNull();
		expect( row( 'ssh-provider' ) ).toBeNull();
		fireEvent.change( searchBox(), { target: { value: 'Local LLM' } } );
		expect( screen.queryByRole( 'option', { name: 'Local LLM' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Clear search' } ) );
		expect( screen.queryByRole( 'tab', { name: 'Agents' } ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Use WordPress Studio with your agents' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Manual MCP setup' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'combobox', { name: 'Default hosting provider' } )
		).not.toBeInTheDocument();
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'opens the Anthropic connection dialog and closes it after connecting', async () => {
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
		fireEvent.click( await screen.findByRole( 'button', { name: 'Use an API key' } ) );
		expect(
			screen.getByRole( 'dialog', { name: 'Anthropic API key' } )
		).toHaveAccessibleDescription(
			expect.stringMatching( /Create a key in the Claude Console\s*, then paste it below./ )
		);
		const input = await screen.findByLabelText( 'Anthropic API key', { selector: 'input' } );
		expect( input ).toHaveAttribute( 'type', 'password' );
		fireEvent.change( input, { target: { value: '  personal-key  ' } } );
		fireEvent.click(
			within( screen.getByRole( 'dialog', { name: 'Anthropic API key' } ) ).getByRole( 'button', {
				name: 'Connect',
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
				name: 'Anthropic actions',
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
		fireEvent.click( await screen.findByRole( 'option', { name: 'Local LLM' } ) );
		fireEvent.click(
			await within( await findProviderRow( 'local-llm-provider' ) ).findByRole( 'button', {
				name: 'Connect',
			} )
		);
		const form = await screen.findByRole( 'dialog', { name: 'Connect to Local LLM' } );
		const save = within( form ).getByRole( 'button', { name: 'Connect' } );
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
		const connectedRow = within( await findProviderRow( 'local-llm-provider' ) );
		expect( await connectedRow.findByText( 'Connected' ) ).toBeVisible();
		expect( connectedRow.getByText( /http:\/\/localhost:11434/ ) ).toBeVisible();
	} );

	it( 'connects with the method the user picks', async () => {
		const { connector } = await setup( { section: 'ai', signedIn: false } );
		fireEvent.click(
			await within( await findProviderRow( 'anthropic-provider' ) ).findByRole( 'button', {
				name: 'Anthropic actions',
			} )
		);
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Replace token…' } ) );
		expect( screen.getByRole( 'dialog', { name: 'Claude subscription' } ) ).toHaveTextContent(
			'claude setup-token'
		);
		expect( screen.getByRole( 'link', { name: 'Claude Code' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Copy' } ) );
		await waitFor( () =>
			expect( connector.copyText ).toHaveBeenCalledWith( 'claude setup-token' )
		);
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
				name: 'Anthropic actions',
			}
		);
		await waitFor( () => expect( manage ).toBeEnabled() );
		fireEvent.click( manage );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Switch to API key…' } ) );
		const input = await screen.findByLabelText( 'Anthropic API key', { selector: 'input' } );
		expect( input ).toHaveAttribute( 'type', 'password' );
		fireEvent.change( input, { target: { value: '  test-key  ' } } );
		const save = () =>
			within( screen.getByRole( 'dialog', { name: 'Anthropic API key' } ) ).getByRole( 'button', {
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
		fireEvent.click( screen.getByRole( 'tab', { name: 'Models' } ) );
		expect( await screen.findByRole( 'tab', { name: 'Models', selected: true } ) ).toBeVisible();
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
