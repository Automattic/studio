import { loadDesignFrame } from '@/test/design-frame';
import { composerText, setComposerText } from '@/test/composer-input';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import {
	changeAnnotation,
	pickAnnotation,
	stageAnnotations,
	setAnnotating,
	removeAnnotations,
	getSiteAnnotations,
} from '@/features/annotations';
import { clearComposerDrafts } from '@/features/composer';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SessionEntry } from '@/data/core';

beforeEach( () => {
	localStorage.clear();
	clearComposerDrafts();
} );
afterEach( () => {
	vi.restoreAllMocks();
	document.documentElement.style.removeProperty( '--motion-duration-quick' );
	act( () => {
		setCommandPaletteOpen( false );
		removeAnnotations(
			'one',
			getSiteAnnotations( 'one' ).notes.map( ( note ) => note.id )
		);
		setAnnotating( 'one', false );
	} );
} );
async function setup( running = true, signedIn = false, path = '/sites/one/new' ) {
	const connector = createFakeConnector( {
		user: signedIn ? TEST_USER : null,
		sites: [
			makeSite( { id: 'one', name: 'First', running } ),
			makeSite( { id: 'two', name: 'Second', running } ),
		],
	} );
	const view = renderApp( { connector, path } );
	await screen.findByRole( 'button', { name: 'Site menu' } );
	if ( screen.queryByRole( 'button', { name: 'Show panel' } ) )
		fireEvent.click( screen.getByRole( 'button', { name: 'Show panel' } ) );
	return { ...view, connector };
}
const selectedTab = () =>
	screen.getAllByRole( 'tab' ).find( ( tab ) => tab.getAttribute( 'aria-selected' ) === 'true' )!;
const activePreview = ( element: 'iframe' | 'webview' ) =>
	document.querySelector( `[data-active-tab] ${ element }` );
async function newBrowserTab() {
	fireEvent.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Browser' } ) );
	await waitFor( () => expect( selectedTab() ).toHaveFocus() );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).not.toHaveFocus();
}

function setupToolLink() {
	const connector = createFakeConnector( {
		sites: [ makeSite( { id: 'one', name: 'First', running: true } ) ],
		sessions: [
			{
				summary: makeSession( { id: 'chat', ownerSiteId: 'one' } ),
				entries: [
					{
						id: 'reply',
						type: 'message',
						message: {
							role: 'assistant',
							content: [
								{
									type: 'text',
									text: 'Updated the [design system](studio:design-system) with warmer colors.',
								},
							],
						},
					} as SessionEntry,
				],
			},
		],
	} );
	return { ...renderApp( { connector, path: '/sessions/chat' } ), connector };
}

it.each( [ true, false ] )(
	'opens a chat tool link in a new tab (panel open: %s)',
	async ( open ) => {
		const { user, connector } = setupToolLink();
		await screen.findByRole( 'button', { name: 'Open Design System' } );
		if ( screen.queryByRole( 'button', { name: 'Show panel' } ) )
			await user.click( screen.getByRole( 'button', { name: 'Show panel' } ) );
		const address = screen.getByRole( 'textbox', { name: 'Address' } );
		await user.clear( address );
		await user.type( address, '/about/{Enter}' );
		const firstTab = screen.getByRole( 'tab', { name: 'First' } );
		const firstPage = document.querySelector( 'iframe' );
		if ( ! open ) await user.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
		await user.click( screen.getByRole( 'button', { name: 'Open Design System' } ) );
		expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 );
		expect( screen.getByRole( 'tab', { name: 'Design System' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		expect( screen.getByRole( 'button', { name: 'Hide panel' } ) ).toBeVisible();
		expect( firstPage ).toBeInTheDocument();
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		await user.click( firstTab );
		expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
			'http://localhost:9010/about/'
		);
	}
);

it( 'shows the captured page only while its browser tab is inactive', async () => {
	const userAgent = window.navigator.userAgent;
	vi.spyOn( window.navigator, 'userAgent', 'get' ).mockReturnValue(
		userAgent + ' Electron/38.0.0'
	);
	const { user } = await setup();
	const first = selectedTab();
	let view = 'first';
	const capturePage = vi.fn( async () => {
		const captured = view;
		return {
			isEmpty: () => false,
			resize: () => ( { toDataURL: () => `data:image/png;base64,${ captured }` } ),
		};
	} );
	const page = activePreview( 'webview' )!;
	Object.defineProperties( page, { clientWidth: { value: 800 }, clientHeight: { value: 700 } } );
	Object.assign( page, { capturePage, getWebContentsId: () => 42 } );
	fireEvent( page, new Event( 'did-finish-load' ) );
	await waitFor( () =>
		expect( capturePage ).toHaveBeenCalledWith( { x: 0, y: 0, width: 800, height: 500 } )
	);
	const expectNoPreviewOnHover = async () => {
		await user.unhover( first );
		await user.hover( first );
		// A negative assertion must outlast the tooltip's hover delay.
		await act( () => new Promise< void >( ( resolve ) => setTimeout( resolve, 800 ) ) );
		expect( screen.queryByRole( 'img', { name: 'Preview of First' } ) ).not.toBeInTheDocument();
	};
	await expectNoPreviewOnHover();
	view = 'scrolled';
	await newBrowserTab();
	await user.unhover( first );
	await user.hover( first );
	await act( () => new Promise< void >( ( resolve ) => setTimeout( resolve, 350 ) ) );
	expect( screen.queryByRole( 'img', { name: 'Preview of First' } ) ).not.toBeInTheDocument();
	expect( await screen.findByRole( 'img', { name: 'Preview of First' } ) ).toHaveAttribute(
		'src',
		'data:image/png;base64,scrolled'
	);
	const close = first
		.closest( '[data-tab-reorder-id]' )!
		.querySelector< HTMLElement >( '[data-tab-close]' )!;
	await user.hover( close );
	expect( screen.getByRole( 'img', { name: 'Preview of First' } ) ).toBeInTheDocument();
	await user.click( first );
	await waitFor( () =>
		expect( screen.queryByRole( 'img', { name: 'Preview of First' } ) ).not.toBeInTheDocument()
	);
	await expectNoPreviewOnHover();
} );

it( 'finishes capturing the outgoing tab after a quick switch', async () => {
	vi.spyOn( window.navigator, 'userAgent', 'get' ).mockReturnValue(
		window.navigator.userAgent + ' Electron/38.0.0'
	);
	const { user } = await setup();
	const first = selectedTab();
	const page = activePreview( 'webview' )!;
	const pane = page.closest( '[data-active-tab]' )!;
	let finishCapture!: () => void;
	const capturePage = vi.fn(
		() =>
			new Promise( ( resolve ) => {
				finishCapture = () =>
					resolve( {
						isEmpty: () => false,
						resize: () => ( { toDataURL: () => 'data:image/png;base64,last-view' } ),
					} );
			} )
	);
	Object.defineProperties( page, { clientWidth: { value: 800 }, clientHeight: { value: 700 } } );
	Object.assign( page, { capturePage, getWebContentsId: () => 42 } );
	fireEvent( page, new Event( 'did-finish-load' ) );
	await newBrowserTab();
	expect( capturePage ).toHaveBeenCalled();
	expect( pane ).toHaveAttribute( 'data-capturing-thumbnail' );
	finishCapture();
	await user.hover( first );
	expect( await screen.findByRole( 'img', { name: 'Preview of First' } ) ).toHaveAttribute(
		'src',
		'data:image/png;base64,last-view'
	);
	expect( pane ).not.toHaveAttribute( 'data-capturing-thumbnail' );
} );

it( 'opens DevTools for the selected browser tab while retaining the other guests', async () => {
	const userAgent = window.navigator.userAgent;
	Object.defineProperty( window.navigator, 'userAgent', {
		value: `${ userAgent } Electron/38.0.0`,
		configurable: true,
	} );
	const openWebviewDevTools = vi.fn().mockResolvedValue( undefined );
	vi.stubGlobal( 'ipcApi', { openWebviewDevTools } );
	try {
		const { user } = await setup();
		const first = selectedTab();
		const firstGuest = document.querySelector( 'webview' )!;
		Object.assign( firstGuest, { getWebContentsId: () => 42 } );
		await newBrowserTab();
		const guests = document.querySelectorAll( 'webview' );
		expect( guests ).toHaveLength( 2 );
		Object.assign( activePreview( 'webview' )!, { getWebContentsId: () => 43 } );
		for ( const id of [ 43, 42 ] ) {
			if ( id === 42 ) await user.click( first );
			screen.getByRole( 'button', { name: 'Browser options' } ).focus();
			await user.keyboard( '{ArrowDown}' );
			await user.click( screen.getByRole( 'menuitem', { name: 'Developer tools' } ) );
			expect( openWebviewDevTools ).toHaveBeenLastCalledWith( id );
		}
		expect( activePreview( 'webview' ) ).toBe( firstGuest );
	} finally {
		Object.defineProperty( window.navigator, 'userAgent', {
			value: userAgent,
			configurable: true,
		} );
		vi.unstubAllGlobals();
	}
} );

it.each( [ 'header', 'shortcut', 'palette' ] )(
	'returns from chat-only view to the preview using the %s',
	async ( control ) => {
		const { connector } = await setup( true, true );
		const page = document.querySelector( 'iframe' );
		const composer = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( composer, 'Keep this draft' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Expand panel' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
		expect( composer ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Show panel' } ) ).toBeVisible();
		if ( control === 'header' ) {
			fireEvent.click( screen.getByRole( 'button', { name: 'Show panel' } ) );
		} else if ( control === 'shortcut' ) {
			act( () => connector.emit( 'onTogglePanel' ) );
		} else {
			act( () => setCommandPaletteOpen( true ) );
			fireEvent.change( await screen.findByRole( 'combobox', { name: 'Search commands' } ), {
				target: { value: 'Toggle panel' },
			} );
			fireEvent.click( await screen.findByRole( 'option', { name: 'Toggle panel' } ) );
		}
		await waitFor( () => expect( composer ).toBeVisible() );
		expect( document.querySelector( 'iframe' ) ).toBe( page );
		fireEvent.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
		await waitFor( () => expect( composer ).toBeVisible() );
		fireEvent.click( screen.getByRole( 'button', { name: 'Show panel' } ) );
		expect( screen.getByRole( 'button', { name: 'Hide panel' } ) ).toHaveAttribute(
			'data-workspace-layout',
			'split'
		);
		expect( composerText( composer ) ).toBe( 'Keep this draft' );
	}
);
it( 'closes the final tab and reopens a fresh preview without restarting the site', async () => {
	const { connector } = await setup();
	const first = screen.getByRole( 'tab', { name: 'First' } );
	const frame = document.querySelector( 'iframe' );
	await newBrowserTab();
	expect( screen.getAllByRole( 'tab' )[ 1 ] ).toHaveAttribute( 'aria-selected', 'true' );
	expect( document.querySelectorAll( 'iframe' ) ).toHaveLength( 2 );
	fireEvent.click( first );
	expect( activePreview( 'iframe' ) ).toBe( frame );
	fireEvent.click( screen.getAllByRole( 'button', { name: 'Close First' } )[ 1 ] );
	expect( first ).toHaveAttribute( 'aria-selected', 'true' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Expand panel' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close First' } ) );
	const show = await screen.findByRole( 'button', { name: 'Show panel' } );
	await waitFor( () => expect( show ).toHaveFocus() );
	expect( frame ).not.toBeInTheDocument();
	fireEvent.click( show );
	expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010'
	);
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
	expect( connector.stopSite ).not.toHaveBeenCalled();
	expect( connector.startSite ).not.toHaveBeenCalled();
} );
it( 'retains separate mounted pages and restores each project’s tabs', async () => {
	await setup();
	const firstFrame = document.querySelector( 'iframe' );
	await newBrowserTab();
	const address = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( address, { target: { value: '/about/' } } );
	fireEvent.submit( address.closest( 'form' )! );
	await waitFor( () => expect( document.querySelectorAll( 'iframe' ) ).toHaveLength( 2 ) );
	expect(
		Array.from( document.querySelectorAll( 'iframe' ) ).map( ( frame ) => frame.src )
	).toContain( 'http://localhost:9010/about/' );
	const tabs = screen.getAllByRole( 'tab' );
	fireEvent.click( tabs[ 0 ] );
	expect( activePreview( 'iframe' ) ).toBe( firstFrame );
	fireEvent.click( tabs[ 1 ] );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010/about/'
	);
	const sites = screen.getByRole( 'group', { name: 'Sites' } );
	fireEvent.click( within( sites ).getByRole( 'button', { name: 'Second' } ) );
	await screen.findByRole( 'tab', { name: 'Second' } );
	fireEvent.click( within( sites ).getByRole( 'button', { name: 'First' } ) );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 ) );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010/about/'
	);
} );
it( 'reloads only the selected tab from the command palette', async () => {
	await setup();
	const first = document.querySelector( 'iframe' );
	await newBrowserTab();
	const second = activePreview( 'iframe' );
	act( () => setCommandPaletteOpen( true ) );
	fireEvent.change( await screen.findByRole( 'combobox', { name: 'Search commands' } ), {
		target: { value: 'Reload' },
	} );
	fireEvent.click( screen.getByRole( 'option', { name: 'Reload' } ) );
	await waitFor( () => expect( second ).not.toBeInTheDocument() );
	expect( first ).toBeInTheDocument();
	fireEvent.click( screen.getAllByRole( 'tab' )[ 0 ] );
	expect( activePreview( 'iframe' ) ).toBe( first );
} );
it( 'restarts at home after stopping a project while another project is open', async () => {
	const { connector } = await setup();
	const firstInput = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( firstInput, { target: { value: '/portfolio/' } } );
	fireEvent.submit( firstInput.closest( 'form' )! );
	await newBrowserTab();
	const input = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( input, { target: { value: '/about/' } } );
	fireEvent.submit( input.closest( 'form' )! );
	const sites = within( screen.getByRole( 'group', { name: 'Sites' } ) );
	fireEvent.click( sites.getByRole( 'button', { name: 'Second' } ) );
	await screen.findByRole( 'tab', { name: 'Second' } );
	await act( () => connector.stopSite( 'one' ) );
	fireEvent.click( sites.getByRole( 'button', { name: 'First' } ) );
	await screen.findByRole( 'button', { name: 'Start First' } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Start First' } ) );
	await waitFor( () => expect( document.querySelectorAll( 'iframe' ) ).toHaveLength( 2 ) );
	document.querySelectorAll( 'iframe' ).forEach( ( frame ) => fireEvent.load( frame ) );
	expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010'
	);
	fireEvent.click( screen.getAllByRole( 'tab' )[ 0 ] );
	expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010/portfolio/'
	);
} );
it( 'keeps stopped and blank tabs empty without a browser bar', async () => {
	const { connector } = await setup( false );
	expect( screen.queryByRole( 'tablist', { name: 'Preview tabs' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'New tab' } ) ).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
	).not.toBeInTheDocument();
	expect( screen.queryByRole( 'textbox', { name: 'Address' } ) ).not.toBeInTheDocument();
	const pane = screen.getByRole( 'complementary', { name: 'Panel' } );
	expect( within( pane ).getByRole( 'group', { name: 'Project tools' } ) ).toBeVisible();
	expect( within( pane ).queryByRole( 'img' ) ).not.toBeInTheDocument();
	expect( document.querySelector( 'iframe' ) ).not.toBeInTheDocument();
	expect( connector.startSite ).not.toHaveBeenCalled();
} );

it( 'opens external addresses outside the project and resets tabs on a new app session', async () => {
	const { connector, unmount } = await setup();
	const input = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( input, { target: { value: 'https://example.com/about' } } );
	fireEvent.submit( input.closest( 'form' )! );
	expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://example.com/about' );
	expect( input ).toHaveValue( 'http://localhost:9010' );
	await newBrowserTab();
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 );
	unmount();
	await setup();
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
} );
it( 'keeps many tabs accessible, navigates by keyboard, and closes to the adjacent tab', async () => {
	const { user } = await setup();
	for ( let i = 0; i < 8; i++ ) await newBrowserTab();
	const tabs = screen.getAllByRole( 'tab' );
	expect( tabs ).toHaveLength( 9 );
	await waitFor( () => expect( selectedTab() ).toHaveFocus() );
	await user.click( tabs[ 1 ] );
	await user.keyboard( '{ArrowRight}' );
	expect( tabs[ 2 ] ).toHaveFocus();
	fireEvent.click( tabs[ 2 ] );
	fireEvent.click( screen.getAllByRole( 'button', { name: 'Close First' } )[ 2 ] );
	expect( screen.getAllByRole( 'tab' )[ 2 ] ).toHaveAttribute( 'aria-selected', 'true' );
	expect( screen.getByRole( 'button', { name: 'New tab' } ) ).toBeVisible();
} );
it( 'keeps Electron navigation and titles independent between mounted tabs', async () => {
	vi.spyOn( navigator, 'userAgent', 'get' ).mockReturnValue( 'Mozilla/5.0 Electron/38.0.0' );
	await setup();
	const prepare = ( el: Element, back: boolean, url: string ) => {
		const goBack = vi.fn();
		Object.assign( el, {
			getWebContentsId: () => ( back ? 2 : 1 ),
			executeJavaScript: vi.fn( async () => '' ),
			canGoBack: () => back,
			canGoForward: () => false,
			goBack,
			loadURL: vi.fn( async () => {} ),
			reload: vi.fn(),
			stop: vi.fn(),
		} );
		fireEvent( el, new Event( 'dom-ready' ) );
		fireEvent( el, Object.assign( new Event( 'did-navigate' ), { url } ) );
		return goBack;
	};
	const first = document.querySelector( 'webview' )!;
	const firstBack = prepare( first, false, 'http://localhost:9010/' );
	await newBrowserTab();
	const input = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( input, { target: { value: '/about/' } } );
	fireEvent.submit( input.closest( 'form' )! );
	await waitFor( () => expect( document.querySelectorAll( 'webview' ) ).toHaveLength( 2 ) );
	const second = activePreview( 'webview' )!;
	const secondBack = prepare( second, true, 'http://localhost:9010/about/' );
	fireEvent(
		second,
		Object.assign( new Event( 'page-title-updated' ), { title: 'About this project' } )
	);
	await screen.findByRole( 'tab', { name: 'About this project' } );
	fireEvent( window, new Event( 'resize' ) );
	fireEvent( second, new Event( 'did-start-loading' ) );
	expect( selectedTab() ).toHaveTextContent( 'About this project' );
	fireEvent(
		second,
		Object.assign( new Event( 'did-navigate' ), { url: 'http://localhost:9010/about/' } )
	);
	expect( selectedTab() ).toHaveTextContent( 'About this project' );
	fireEvent(
		second,
		Object.assign( new Event( 'page-title-updated' ), { title: 'Updated page title' } )
	);
	expect( selectedTab() ).toHaveTextContent( 'Updated page title' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( secondBack ).toHaveBeenCalledOnce();
	expect( firstBack ).not.toHaveBeenCalled();
	fireEvent.click( screen.getAllByRole( 'tab' )[ 0 ] );
	expect( screen.getByRole( 'button', { name: 'Back' } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	expect( activePreview( 'webview' ) ).toBe( first );
	await act( async () => {} );
} );

it( 'names an Admin tab after its screen and falls back to Admin without a title', async () => {
	vi.spyOn( navigator, 'userAgent', 'get' ).mockReturnValue( 'Mozilla/5.0 Electron/38.0.0' );
	await setup();
	fireEvent.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Admin' } ) );
	await waitFor( () =>
		expect( screen.getByRole( 'tab', { name: 'Admin' } ) ).toBe( selectedTab() )
	);
	const page = activePreview( 'webview' )!;
	fireEvent(
		page,
		Object.assign( new Event( 'page-title-updated' ), { title: 'Posts ‹ First — WordPress' } )
	);
	expect( screen.getByRole( 'tab', { name: 'Posts' } ) ).toBe( selectedTab() );
	fireEvent( page, Object.assign( new Event( 'page-title-updated' ), { title: ' ' } ) );
	expect( screen.getByRole( 'tab', { name: 'Admin' } ) ).toBe( selectedTab() );
} );

it( 'uses the live page title when available and restores the domain fallback for an untitled page', async () => {
	vi.spyOn( navigator, 'userAgent', 'get' ).mockReturnValue( 'Mozilla/5.0 Electron/38.0.0' );
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{
			listAccountSites: async () =>
				[ { id: 42, url: 'https://live.example', name: '', syncSupport: 'syncable' } ] as never,
		}
	);
	renderApp( { connector, path: '/sites/wpcom%3A42' } );
	const tabs = within( await screen.findByRole( 'tablist', { name: 'Preview tabs' } ) );
	const tab = tabs.getByRole( 'tab', { name: 'live.example' } );
	const page = activePreview( 'webview' )!;
	fireEvent( page, Object.assign( new Event( 'page-title-updated' ), { title: 'WordPress.com' } ) );
	expect( tabs.getByRole( 'tab', { name: 'WordPress.com' } ) ).toBe( tab );
	fireEvent( page, Object.assign( new Event( 'page-title-updated' ), { title: '   ' } ) );
	expect( tabs.getByRole( 'tab', { name: 'live.example' } ) ).toBe( tab );
} );

it( 'opens the right-clicked tab in the preferred browser without selecting it', async () => {
	const { connector } = await setup();
	await act( () => connector.setUserPreferences( { browser: 'firefox' } ) );
	const address = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( address, { target: { value: '/about/?source=preview#team' } } );
	fireEvent.submit( address.closest( 'form' )! );
	await newBrowserTab();
	const tabs = screen.getAllByRole( 'tab' );
	fireEvent.contextMenu( tabs[ 0 ] );
	const open = await screen.findByRole( 'menuitem', { name: 'Open in Firefox' } );
	expect( open ).toBeEnabled();
	expect( screen.getAllByRole( 'separator' ) ).toHaveLength( 2 );
	fireEvent.click( open );
	expect( connector.openSiteUrl ).toHaveBeenCalledWith( 'one', '/about/?source=preview#team', {
		autoLogin: false,
	} );
	expect( tabs[ 1 ] ).toHaveAttribute( 'aria-selected', 'true' );
} );

it.each( [
	'/wp-admin/edit.php?post_type=page',
	'/phpmyadmin/index.php?route=/database/structure&db=wordpress',
] )( 'preserves authenticated tool navigation when opening %s externally', async ( path ) => {
	const { connector } = await setup();
	const address = screen.getByRole( 'textbox', { name: 'Address' } );
	fireEvent.change( address, { target: { value: path } } );
	fireEvent.submit( address.closest( 'form' )! );
	fireEvent.contextMenu( selectedTab() );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in Browser' } ) );
	const target = path.startsWith( '/wp-admin/' )
		? `/studio-auto-login?redirect_to=${ encodeURIComponent( `http://localhost:9010${ path }` ) }`
		: path;
	expect( connector.openSiteUrl ).toHaveBeenCalledWith( 'one', target, {
		autoLogin: ! path.startsWith( '/wp-admin/' ),
	} );
} );

it( 'opens the email folder from an unselected tab without changing tabs', async () => {
	vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( 'Win32' );
	const { connector } = await setup();
	await act( () => connector.setUserPreferences( { browser: 'firefox' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Email log' } ) );
	const active = screen.getByRole( 'tab', { name: 'First' } );
	fireEvent.click( active );
	fireEvent.contextMenu( await screen.findByRole( 'tab', { name: 'Email log' } ) );
	const open = await screen.findByRole( 'menuitem', { name: 'Open in File Explorer' } );
	fireEvent.click( open );
	expect( connector.openSiteEmailFolder ).toHaveBeenCalledExactlyOnceWith( 'one' );
	expect( connector.openSiteUrl ).not.toHaveBeenCalled();
	expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	expect( active ).toHaveAttribute( 'aria-selected', 'true' );
} );

it( 'closes tabs from the context menu without selecting the right-clicked tab', async () => {
	await setup();
	for ( let i = 0; i < 3; i++ ) await newBrowserTab();
	const tabs = screen.getAllByRole( 'tab' );
	await waitFor( () => expect( tabs[ 3 ] ).toHaveFocus() );
	fireEvent.contextMenu( tabs[ 1 ] );
	expect( tabs[ 3 ] ).toHaveAttribute( 'aria-selected', 'true' );
	expect( screen.getAllByRole( 'menuitem' ).map( ( item ) => item.textContent ) ).toEqual( [
		'New tab',
		'Close tab',
		'Close other tabs',
		'Close all tabs',
		'Open in Browser',
	] );
	fireEvent.click( screen.getByRole( 'menuitem', { name: /^Close tab$/ } ) );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 3 ) );
	fireEvent.contextMenu( tabs[ 2 ] );
	fireEvent.click( screen.getByRole( 'menuitem', { name: /^Close tab$/ } ) );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 ) );
	expect( tabs[ 3 ] ).toHaveAttribute( 'aria-selected', 'true' );
	await waitFor( () => expect( tabs[ 3 ] ).toHaveFocus() );
	fireEvent.contextMenu( tabs[ 0 ] );
	await screen.findByRole( 'menuitem', { name: /^Close other tab$/ } );
	expect( screen.getAllByRole( 'menuitem' ).map( ( item ) => item.textContent ) ).toEqual( [
		'New tab',
		'Close tab',
		'Close other tab',
		'Open in Browser',
	] );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Close other tab$/ } ) );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 ) );
	const remaining = screen.getByRole( 'tab', { name: 'First' } );
	expect( remaining ).toHaveAttribute( 'aria-selected', 'true' );
	await waitFor( () => expect( remaining ).toHaveFocus() );
	fireEvent.contextMenu( remaining );
	expect( screen.getAllByRole( 'menuitem' ).map( ( item ) => item.textContent ) ).toEqual( [
		'New tab',
		'Close tab',
		'Open in Browser',
	] );
	expect( screen.getAllByRole( 'separator' ) ).toHaveLength( 1 );
	fireEvent.click( screen.getByRole( 'menuitem', { name: /^Close tab$/ } ) );
	await screen.findByRole( 'button', { name: 'Show panel' } );
} );

it( 'opens the tab menu from the keyboard and hides the panel when closing all tabs', async () => {
	const { connector } = await setup();
	await newBrowserTab();
	await newBrowserTab();
	const tab = screen.getAllByRole( 'tab' )[ 2 ];
	fireEvent.focus( tab );
	fireEvent.keyDown( tab, { key: 'F10', shiftKey: true } );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Close all tabs' } ) );
	const show = await screen.findByRole( 'button', { name: 'Show panel' } );
	await waitFor( () => expect( show ).toHaveFocus() );
	fireEvent.click( show );
	await screen.findByRole( 'textbox', { name: 'Address' } );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
	expect( connector.stopSite ).not.toHaveBeenCalled();
} );

it( 'keeps Admin in the preview picker while the site menu offers it externally', async () => {
	const { user } = await setup();
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	const labels = ( await screen.findAllByRole( 'menuitem' ) ).map( ( item ) => item.textContent );
	expect( labels ).toEqual( [ 'BrowserB', 'AdminA', 'DatabaseD', 'Email logE' ] );
	await user.keyboard( '{Escape}' );
	await user.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
	const database = await screen.findByRole( 'menuitem', { name: 'Database' } );
	const tools = database.closest( '[role="menu"]' ) as HTMLElement;
	expect(
		within( tools )
			.getAllByRole( 'menuitem' )
			.map( ( item ) => item.textContent )
	).toEqual( labels.filter( ( label ) => label !== 'AdminA' ) );
	await user.keyboard( '{Escape}{Escape}' );
	for ( const name of [ 'Admin', 'Database' ] ) {
		await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
		const item = await screen.findByRole( 'menuitem', { name } );
		const icon = item.querySelector( 'svg' )!.innerHTML;
		await user.click( item );
		expect( screen.getByRole( 'tab', { name } ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( screen.getByRole( 'tab', { name } ).querySelector( 'svg' )!.innerHTML ).toBe( icon );
		await waitFor( () => expect( selectedTab() ).toHaveFocus() );
	}
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 3 );
	const sources = Array.from( document.querySelectorAll( 'iframe' ), ( frame ) => frame.src );
	expect( sources.some( ( src ) => src.includes( 'studio-auto-login' ) ) ).toBe( true );
	expect( sources.some( ( src ) => src.includes( 'phpmyadmin' ) ) ).toBe( true );
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Email log' } ) );
	expect( screen.getByRole( 'tab', { name: 'Email log' } ) ).toHaveAttribute(
		'aria-selected',
		'true'
	);
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 4 );
	expect(
		screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
	).not.toBeInTheDocument();
} );

it( 'starts a stopped project from Browser and uses its first preview tab', async () => {
	const { connector, user } = await setup( false );
	await user.click( screen.getByRole( 'button', { name: 'Start site B' } ) );
	expect( await screen.findByRole( 'button', { name: 'New tab' } ) ).toBeVisible();
	await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
	await waitFor( () => expect( document.querySelector( 'iframe' ) ).not.toBeNull() );
	fireEvent.load( document.querySelector( 'iframe' )! );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 ) );
	expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010'
	);
} );

it.each( [
	[ 'b', 'localhost:9010/' ],
	[ 'a', 'studio-auto-login' ],
	[ 'D', 'phpmyadmin' ],
] )( 'opens a new tool tab with %s while the plus menu is open', async ( key, destination ) => {
	const { user } = await setup();
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	await screen.findByRole( 'menuitem', { name: 'Browser' } );
	await user.keyboard( key );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 ) );
	const selected = document.querySelector( '[data-active-tab] iframe' ) as HTMLIFrameElement;
	expect( selected.src ).toContain( destination );
	expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
} );

it( 'uses the same letter shortcuts in Tools without intercepting modified keys or chat text', async () => {
	const { connector, user } = await setup();
	await user.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
	await screen.findByRole( 'menuitem', { name: 'Email log' } );
	await user.keyboard( '{Control>}e{/Control}' );
	expect( connector.openSiteEmailFolder ).not.toHaveBeenCalled();
	await user.keyboard( 'e' );
	expect( screen.getByRole( 'tab', { name: 'Email log' } ) ).toHaveAttribute(
		'aria-selected',
		'true'
	);
	const composer = screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
	await user.type( composer, 'bwdse' );
	expect( composerText( composer ) ).toBe( 'bwdse' );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 );
	expect( connector.openSiteEmailFolder ).not.toHaveBeenCalled();
} );

it( 'only offers the design-system shortcut when a design system is available', async () => {
	const { connector, queryClient, user } = await setup();
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	await screen.findByRole( 'menuitem', { name: 'Browser' } );
	await user.keyboard( 's' );
	expect( screen.queryByRole( 'menuitem', { name: 'Design System' } ) ).not.toBeInTheDocument();
	await user.keyboard( '{Escape}' );
	connector.getSiteDesign.mockResolvedValue( { design: '# Invalid design', themeJson: {} } );
	await act( async () => {
		await queryClient.invalidateQueries( { queryKey: [ 'site-design', 'one' ] } );
	} );
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	await screen.findByRole( 'menuitem', { name: 'Browser' } );
	expect( screen.queryByRole( 'menuitem', { name: 'Design System' } ) ).not.toBeInTheDocument();
	await user.keyboard( '{Escape}' );
	connector.getSiteDesign.mockResolvedValue( {
		design: `---
colors:
  primary: "#c2552b"
  background: "#ffffff"
typography:
  body:
    fontFamily: "Inter"
---
# Design system`,
		themeJson: {},
	} );
	await act( async () => {
		await queryClient.invalidateQueries( { queryKey: [ 'site-design', 'one' ] } );
	} );
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	const design = await screen.findByRole( 'menuitem', { name: 'Design System' } );
	expect( design ).toHaveAttribute( 'aria-keyshortcuts', 'S' );
	const designIcon = design.querySelector( 'svg' )!.innerHTML;
	await user.keyboard( 's' );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 ) );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue( 'Design System' );
	expect(
		screen.getByRole( 'tab', { name: 'Design System' } ).querySelector( 'svg' )!.innerHTML
	).toBe( designIcon );
	expect( screen.getByRole( 'tab', { name: 'Design System' } ) ).toHaveAttribute(
		'aria-selected',
		'true'
	);
} );

it.each( [ false, true ] )(
	'animates startup from the Browser menu before the server is ready (blank tab: %s)',
	async ( blank ) => {
		const { connector, user } = await setup( blank );
		if ( blank ) {
			fireEvent.click( screen.getByRole( 'button', { name: 'Close First' } ) );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Stop site' } ) );
			await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
			await screen.findByRole( 'button', { name: 'Start First' } );
			fireEvent.click( screen.getByRole( 'button', { name: 'Show panel' } ) );
		}
		let resume!: () => void;
		const ready = new Promise< void >( ( resolve ) => {
			resume = resolve;
		} );
		const start = connector.startSite.getMockImplementation()!;
		connector.startSite.mockImplementation( async ( id ) => {
			await ready;
			return start( id );
		} );
		await user.click( screen.getByRole( 'button', { name: 'Start site B' } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
		const preview = screen.getByRole( 'complementary', { name: 'Panel' } );
		expect( within( preview ).getByText( 'Loading site preview' ) ).toBeInTheDocument();
		expect( preview.querySelector( 'canvas' ) ).not.toBeNull();
		expect( preview.querySelector( 'span[aria-hidden="true"][data-active]' ) ).not.toBeNull();
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		await act( async () => {
			resume();
			await ready;
		} );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).not.toBeNull() );
		fireEvent.load( document.querySelector( 'iframe' )! );
		await waitFor( () =>
			expect( screen.queryByText( 'Loading site preview' ) ).not.toBeInTheDocument()
		);
		expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
			'http://localhost:9010'
		);
	}
);

it( 'closes the final tab from the site home and leaves the site running', async () => {
	const { connector, history } = await setup( true, false, '/sites/one' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close First' } ) );
	await screen.findByRole( 'button', { name: 'Show panel' } );
	expect( history.location.pathname ).toBe( '/sites/one/new' );
	expect( connector.stopSite ).not.toHaveBeenCalled();
	expect( connector.state.sites[ 0 ].running ).toBe( true );
} );

it.each( [ false, true ] )(
	'opens Browser from Tools in its own tab (running: %s)',
	async ( running ) => {
		const { connector, user } = await setup( running );
		if ( running ) {
			const address = screen.getByRole( 'textbox', { name: 'Address' } );
			fireEvent.change( address, { target: { value: '/about/' } } );
			fireEvent.submit( address.closest( 'form' )! );
		}
		const original = document.querySelector( 'iframe' );
		await user.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Browser' } ) );
		await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( running ? 2 : 1 ) );
		if ( ! running ) {
			expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' );
			fireEvent.load( document.querySelector( 'iframe' )! );
		}
		await waitFor( () =>
			expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
				'http://localhost:9010'
			)
		);
		if ( running ) {
			expect( original ).toBeInTheDocument();
			expect( original?.src ).toContain( '/about/' );
			fireEvent.click( screen.getAllByRole( 'tab' )[ 0 ] );
			expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
				'http://localhost:9010/about/'
			);
		}
	}
);

it( 'opens the new-tab menu with the primary T shortcut, including from closed preview', async () => {
	const { user } = await setup();
	const button = screen.getByRole( 'button', { name: 'New tab' } );
	expect( button ).toHaveAttribute( 'aria-keyshortcuts' );
	await user.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
	const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
	fireEvent.keyDown( document, { key: 't', code: 'KeyT', metaKey: isApple, ctrlKey: ! isApple } );
	await screen.findByRole( 'menuitem', { name: 'Browser' } );
	expect( screen.getByRole( 'button', { name: 'Hide panel' } ) ).toBeVisible();
	await user.keyboard( '{Escape}' );
	fireEvent.keyDown( document, {
		key: 't',
		code: 'KeyT',
		metaKey: isApple,
		ctrlKey: ! isApple,
		shiftKey: true,
	} );
	expect( screen.queryByRole( 'menuitem', { name: 'Browser' } ) ).not.toBeInTheDocument();
} );

it( 'focuses the centered tools with the primary T shortcut on a stopped site', async () => {
	const { user } = await setup( false );
	await user.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
	const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
	fireEvent.keyDown( document, { key: 't', code: 'KeyT', metaKey: isApple, ctrlKey: ! isApple } );
	await waitFor( () =>
		expect( screen.getByRole( 'button', { name: 'Start site B' } ) ).toHaveFocus()
	);
} );

it( 'lets the user choose a tool before creating a tab with the primary T shortcut', async () => {
	const { user } = await setup();
	const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
	fireEvent.keyDown( document, { key: 't', code: 'KeyT', metaKey: isApple, ctrlKey: ! isApple } );
	const admin = await screen.findByRole( 'menuitem', { name: 'Admin' } );
	expect( screen.getAllByRole( 'tab', { hidden: true } ) ).toHaveLength( 1 );
	await user.click( admin );
	expect( screen.getByRole( 'tab', { name: 'Admin' } ) ).toHaveAttribute( 'aria-selected', 'true' );
} );

it( 'opens a new tab from the tab context menu', async () => {
	await setup();
	fireEvent.contextMenu( selectedTab() );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'New tab' } ) );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 ) );
	expect( screen.getAllByRole( 'tab' )[ 1 ] ).toHaveAttribute( 'aria-selected', 'true' );
} );

it.each( [ 'composer', 'sidebar', 'palette' ] )(
	'loads the normal project preview when started from the %s after closing the last tab and stopping',
	async ( control ) => {
		const { connector } = await setup();
		fireEvent.click( screen.getByRole( 'button', { name: 'Close First' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Stop site' } ) );
		await screen.findByRole( 'button', { name: 'Start First' } );
		let resume!: () => void;
		const ready = new Promise< void >( ( resolve ) => {
			resume = resolve;
		} );
		const start = connector.startSite.getMockImplementation()!;
		connector.startSite.mockImplementation( async ( id ) => {
			await ready;
			return start( id );
		} );
		if ( control === 'sidebar' ) {
			fireEvent.click( screen.getByRole( 'button', { name: 'Start First' } ) );
		} else if ( control === 'composer' ) {
			fireEvent.click( await screen.findByRole( 'button', { name: 'Add' } ) );
			fireEvent.click( await screen.findByRole( 'option', { name: 'Start site' } ) );
		} else {
			const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
			fireEvent.keyDown( document, {
				key: 'k',
				code: 'KeyK',
				metaKey: isApple,
				ctrlKey: ! isApple,
			} );
			fireEvent.change( await screen.findByLabelText( 'Search commands' ), {
				target: { value: 'Start site' },
			} );
			fireEvent.click( await screen.findByRole( 'option', { name: /^Start site/ } ) );
		}
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
		await act( async () => {
			resume();
			await ready;
		} );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).not.toBeNull() );
		expect( screen.queryByRole( 'tab', { name: 'New tab' } ) ).not.toBeInTheDocument();
		fireEvent.load( document.querySelector( 'iframe' )! );
		await screen.findByRole( 'tab', { name: 'First' } );
		expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
		expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
			'http://localhost:9010'
		);
	}
);

function tabPointer( type: string, x: number, y = 26, pointerId = 1 ) {
	const event = new MouseEvent( type, {
		bubbles: true,
		cancelable: true,
		button: 0,
		clientX: x,
		clientY: y,
	} );
	Object.defineProperty( event, 'pointerId', { value: pointerId } );
	return event;
}
async function sortableTabs() {
	await setup();
	for ( const name of [ 'Admin', 'Database' ] ) {
		fireEvent.click( screen.getByRole( 'button', { name: 'New tab' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name } ) );
		await waitFor( () => expect( selectedTab() ).toHaveFocus() );
	}
	const tabs = screen.getAllByRole( 'tab' );
	const list = screen.getByRole( 'tablist', { name: 'Preview tabs' } );
	tabs.forEach( ( tab ) => {
		const row = tab.closest< HTMLElement >( '[data-tab-reorder-id]' )!;
		vi.spyOn( row, 'getBoundingClientRect' ).mockImplementation(
			() =>
				new DOMRect(
					20 + Array.from( list.querySelectorAll( '[data-tab-reorder-id]' ) ).indexOf( row ) * 162,
					10,
					160,
					32
				)
		);
	} );
	vi.spyOn(
		screen.getByRole( 'tablist', { name: 'Preview tabs' } ),
		'getBoundingClientRect'
	).mockReturnValue( new DOMRect( 20, 10, 484, 32 ) );
	return tabs;
}
function expectPreviewPanesToStayAttached( reorder: () => void ) {
	const paneHost = document.querySelector( '[data-active-tab]' )!.parentElement!;
	// A moved pane can disconnect its preview even when React reuses the DOM node.
	const observer = new MutationObserver( () => {} );
	observer.observe( paneHost, { childList: true } );
	try {
		reorder();
		const removed = observer
			.takeRecords()
			.flatMap( ( record ) => Array.from( record.removedNodes ) );
		expect( removed ).toHaveLength( 0 );
	} finally {
		observer.disconnect();
	}
}
it( 'lets the only browser tab be picked up without changing its page or selection', async () => {
	await setup();
	const tab = selectedTab();
	const page = document.querySelector( 'iframe' );
	fireEvent( tab, tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 200, 100 ) );
	const dragPreview = document.querySelector( '[data-tab-drag-preview]' );
	expect( dragPreview ).toHaveTextContent( 'First' );
	expect( dragPreview ).toHaveAttribute( 'data-preview-selected' );
	fireEvent( window, tabPointer( 'pointerup', 200, 100 ) );
	expect( dragPreview ).toHaveAttribute( 'data-landing' );
	expect( dragPreview ).toHaveAttribute( 'data-preview-selected' );
	await waitFor( () => expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull() );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
	expect( selectedTab() ).toBe( tab );
	expect( document.querySelector( 'iframe' ) ).toBe( page );
} );
it( 'leaves normal clicks uncaptured until a drag starts', async () => {
	const tabs = await sortableTabs();
	const list = screen.getByRole( 'tablist', { name: 'Preview tabs' } );
	const bounds = vi.mocked(
		tabs[ 0 ].closest< HTMLElement >( '[data-tab-reorder-id]' )!.getBoundingClientRect
	);
	bounds.mockClear();
	const capture = vi.fn();
	Object.defineProperty( list, 'setPointerCapture', { value: capture, configurable: true } );
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 42 ) );
	expect( capture ).not.toHaveBeenCalled();
	expect( bounds ).not.toHaveBeenCalled();
	fireEvent( tabs[ 0 ], tabPointer( 'pointerup', 42 ) );
	fireEvent.click( tabs[ 0 ] );
	expect( selectedTab() ).toBe( tabs[ 0 ] );
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	expect( capture ).toHaveBeenCalledWith( 1 );
	expect( bounds ).toHaveBeenCalledTimes( 1 );
	fireEvent( window, tabPointer( 'pointercancel', 440 ) );
} );
it( 'leaves touch swipes available for scrolling rather than reordering', async () => {
	const tabs = await sortableTabs();
	const down = tabPointer( 'pointerdown', 40 );
	Object.defineProperty( down, 'pointerType', { value: 'touch' } );
	fireEvent( tabs[ 0 ], down );
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	fireEvent( window, tabPointer( 'pointerup', 440 ) );
	expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull();
	expect( screen.getAllByRole( 'tab' ) ).toEqual( tabs );
} );
it( 'moves neighboring tabs aside with one opaque drag chip and preserves pages after dropping', async () => {
	const tabs = await sortableTabs();
	const first = tabs[ 0 ].closest< HTMLElement >( '[data-tab-reorder-id]' )!;
	document.documentElement.style.setProperty( '--motion-duration-quick', '180ms' );
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 42 ) );
	expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull();
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	expect( document.querySelectorAll( '[data-tab-drag-preview]' ) ).toHaveLength( 1 );
	expect( document.querySelector( '[data-tab-drag-preview]' ) ).not.toHaveAttribute(
		'data-preview-selected'
	);
	expect( first ).toHaveAttribute( 'data-drag-source' );
	expect( tabs[ 1 ].parentElement ).toHaveStyle( { transform: 'translateX(-162px)' } );
	expect( tabs[ 2 ].parentElement ).toHaveStyle( { transform: 'translateX(-162px)' } );
	expectPreviewPanesToStayAttached( () => fireEvent( window, tabPointer( 'pointerup', 440 ) ) );
	await waitFor( () =>
		expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
			'Admin',
			'Database',
			'First',
		] )
	);
	await waitFor( () => expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull() );
	expect( selectedTab() ).toHaveTextContent( 'Database' );
	expect( screen.getByText( 'First moved to position 3 of 3' ) ).toBeInTheDocument();
} );
it.each( [
	{ x: -1000, y: -1000 },
	{ x: 2000, y: 2000 },
	{ x: 300, y: 200 },
] )( 'follows the pointer without window bounds at $x, $y', async ( { x, y } ) => {
	const tabs = await sortableTabs();
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', x, y ) );
	const left = x - 20;
	const top = y - 16;
	expect( document.querySelector( '[data-tab-drag-preview]' ) ).toHaveStyle( {
		transform: `translate3d(${ left }px, ${ top }px, 0)`,
	} );
	fireEvent( window, tabPointer( 'pointercancel', x, y ) );
} );
it.each( [ 'escape', 'cancel' ] )( 'cancels tab sorting on %s', async ( reason ) => {
	const tabs = await sortableTabs();
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	if ( reason === 'escape' ) fireEvent.keyDown( window, { key: 'Escape' } );
	else fireEvent( window, tabPointer( 'pointercancel', 440 ) );
	await waitFor( () => expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull() );
	expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
		'First',
		'Admin',
		'Database',
	] );
} );
it( 'keeps the reordered position when released below the tab row', async () => {
	const tabs = await sortableTabs();
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 440, 200 ) );
	expect( tabs[ 1 ].parentElement ).toHaveStyle( { transform: 'translateX(-162px)' } );
	fireEvent( window, tabPointer( 'pointerup', 440, 200 ) );
	expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
		'Admin',
		'Database',
		'First',
	] );
	await waitFor( () => expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull() );
} );
it( 'keeps close controls separate from drag and preserves pages when reordering by keyboard', async () => {
	const tabs = await sortableTabs();
	const close = screen.getByRole( 'button', { name: 'Close First' } );
	fireEvent( close, tabPointer( 'pointerdown', 155 ) );
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull();
	fireEvent.click( tabs[ 0 ] );
	expectPreviewPanesToStayAttached( () =>
		fireEvent.keyDown( tabs[ 0 ], { key: 'ArrowRight', altKey: true, shiftKey: true } )
	);
	await waitFor( () => expect( screen.getAllByRole( 'tab' )[ 1 ] ).toHaveFocus() );
	expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
		'Admin',
		'First',
		'Database',
	] );
	expect( selectedTab() ).toHaveTextContent( 'First' );
	fireEvent.click( close );
	expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
		'Admin',
		'Database',
	] );
} );

it( 'commits a dropped order before another drag interrupts its landing', async () => {
	const tabs = await sortableTabs();
	document.documentElement.style.setProperty( '--motion-duration-quick', '180ms' );
	fireEvent( tabs[ 0 ], tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	fireEvent( window, tabPointer( 'pointerup', 440 ) );
	expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
		'Admin',
		'Database',
		'First',
	] );
	expect( document.querySelector( '[data-tab-drag-preview][data-landing]' ) ).toBeInTheDocument();
	const admin = screen.getByRole( 'tab', { name: 'Admin' } );
	fireEvent( admin, tabPointer( 'pointerdown', 40 ) );
	fireEvent( window, tabPointer( 'pointermove', 440 ) );
	fireEvent( window, tabPointer( 'pointerup', 440 ) );
	await waitFor( () => expect( document.querySelector( '[data-tab-drag-preview]' ) ).toBeNull() );
	expect( screen.getAllByRole( 'tab' ).map( ( tab ) => tab.textContent ) ).toEqual( [
		'Database',
		'First',
		'Admin',
	] );
} );

it( 'selects an existing project tab when reviewing a note on its page', async () => {
	const connector = createFakeConnector( {
		sites: [ makeSite( { id: 'one', name: 'First', running: true } ) ],
		user: TEST_USER,
	} );
	connector.capabilities.annotatePreview = true;
	renderApp( { connector, path: '/sites/one/new' } );
	await screen.findByRole( 'button', { name: 'Site menu' } );
	if ( screen.queryByRole( 'button', { name: 'Show panel' } ) )
		fireEvent.click( screen.getByRole( 'button', { name: 'Show panel' } ) );
	const go = async ( path: string ) => {
		const input = screen.getByRole( 'textbox', { name: 'Address' } );
		fireEvent.change( input, { target: { value: path } } );
		fireEvent.submit( input.closest( 'form' )! );
	};
	await go( '/about/' );
	await newBrowserTab();
	await go( '/other/' );
	let id = '';
	act( () => {
		setAnnotating( 'one', true );
		id = pickAnnotation( 'one', { selector: 'h1', path: '/about/' } )!;
		changeAnnotation( 'one', id, { comment: 'Fix this title' } );
		stageAnnotations( 'one', [ id ], true );
		setAnnotating( 'one', false );
	} );
	fireEvent.click( await screen.findByRole( 'button', { name: '1 annotation' } ) );

	await waitFor( () =>
		expect( screen.getAllByRole( 'tab' )[ 0 ] ).toHaveAttribute( 'aria-selected', 'true' )
	);
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010/about/'
	);
	expect( getSiteAnnotations( 'one' ).editingId ).toBe( id );
	let draft = '';
	act( () => {
		draft = pickAnnotation( 'one', { selector: 'p', path: '/about/' } )!;
		changeAnnotation( 'one', draft, { comment: 'Finish this note first' } );
		setAnnotating( 'one', false );
	} );
	fireEvent.click( screen.getByRole( 'button', { name: '1 annotation' } ) );

	expect( getSiteAnnotations( 'one' ).editingId ).toBe( draft );
	expect( getSiteAnnotations( 'one' ).active ).toBe( true );
	expect( getSiteAnnotations( 'one' ).notes ).toHaveLength( 2 );
} );

it( 'reopens a batched design note in its existing tab without scrolling', async () => {
	const { connector, queryClient, user } = await setup( true, true );
	const design = {
		design:
			'---\nname: First\ncolors:\n  primary: "#3858e9"\n  background: "#ffffff"\ntypography:\n  body:\n    fontFamily: "Inter"\n---',
		themeJson: {},
	};
	connector.getSiteDesign.mockResolvedValue( design );
	await act( () => queryClient.setQueryData( [ 'site-design', 'one' ], design ) );
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Design System' } ) );
	await waitFor( () => expect( selectedTab() ).toHaveFocus() );
	await loadDesignFrame();
	let id = '';
	act( () => {
		setAnnotating( 'one', true );
		id = pickAnnotation( 'one', { targetKey: 'name', path: 'DESIGN.md' } )!;
		changeAnnotation( 'one', id, { comment: 'Give this title more space' } );
		stageAnnotations( 'one', [ id ], true );
		setAnnotating( 'one', false );
	} );
	await newBrowserTab();
	await user.click( screen.getByRole( 'button', { name: '1 annotation' } ) );

	expect( screen.getByRole( 'tab', { name: 'Design System' } ) ).toHaveAttribute(
		'aria-selected',
		'true'
	);
	expect( await screen.findByRole( 'textbox', { name: 'Describe the change' } ) ).toHaveValue(
		'Give this title more space'
	);
} );

it( 'opens a WordPress style board without DESIGN.md and reloads saved style changes', async () => {
	const { connector, queryClient, user } = await setup();
	const board = ( color: string ) => ( {
		design: null,
		themeJson: {
			settings: {
				color: {
					palette: {
						theme: [
							{ slug: 'ink', color: '#111111' },
							{ slug: 'base', color: '#ffffff' },
							{ slug: 'accent', color },
						],
					},
				},
			},
			styles: { typography: { fontFamily: 'Inter, sans-serif' } },
		},
	} );
	connector.getSiteDesign.mockResolvedValue( board( '#123456' ) );
	await act( () => queryClient.invalidateQueries( { queryKey: [ 'site-design', 'one' ] } ) );
	await user.click( screen.getByRole( 'button', { name: 'New tab' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Design System' } ) );
	const boardQueries = await loadDesignFrame();
	expect( await boardQueries.findByRole( 'heading', { name: 'Color' } ) ).toBeVisible();
	expect( boardQueries.getByText( '#123456' ) ).toBeVisible();
	expect( screen.queryByText( /DESIGN.md/ ) ).not.toBeInTheDocument();
	expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toBeEnabled();
	connector.getSiteDesign.mockResolvedValue( board( '#654321' ) );
	await user.click( screen.getByRole( 'button', { name: 'Reload' } ) );
	expect( await boardQueries.findByText( '#654321' ) ).toBeVisible();
	expect( boardQueries.queryByText( '#123456' ) ).not.toBeInTheDocument();
} );

it.each( [ 'Database', 'Email log' ] )(
	'keeps the current tab when opening %s from the site menu',
	async ( name ) => {
		const { user } = await setup();
		const originalTab = selectedTab();
		await user.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		await screen.findByRole( 'menuitem', { name } );
		await user.keyboard( name[ 0 ].toLowerCase() );
		await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 ) );
		expect( originalTab ).toBeInTheDocument();
		expect( screen.getByRole( 'tab', { name } ) ).toHaveAttribute( 'aria-selected', 'true' );
	}
);

it( 'opens a preview link in a background tab and ignores messages from other origins', async () => {
	const { user } = await setup();
	const current = screen.getByRole( 'tab', { name: 'First' } );
	const frame = document.querySelector( 'iframe' )!;
	const post = vi.spyOn( frame.contentWindow!, 'postMessage' );
	fireEvent.load( frame );
	const [ init ] = post.mock.calls.find(
		( [ message ] ) => message.type === 'studio:preview-shortcuts:init'
	)!;
	const send = ( origin: string, url: string ) =>
		fireEvent(
			window,
			new MessageEvent( 'message', {
				source: frame.contentWindow,
				origin,
				data: { type: 'studio:preview:open-link', navigationId: init.navigationId, url },
			} )
		);
	const origin = new URL( frame.src ).origin;
	send( 'https://example.org', `${ origin }/about/` );
	send( origin, 'https://example.org/about/' );
	expect( screen.getAllByRole( 'tab' ) ).toEqual( [ current ] );
	send( origin, `${ origin }/about/?from=preview#team` );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 2 );
	expect( current ).toHaveAttribute( 'aria-selected', 'true' );
	await user.click( screen.getAllByRole( 'tab' )[ 1 ] );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		`${ origin }/about/?from=preview#team`
	);
} );

function mockWorkspaceWidth( narrow = true ) {
	const matchMedia = window.matchMedia.bind( window );
	const media = Object.assign( new EventTarget(), {
		media: NARROW_WORKSPACE_QUERY,
		matches: narrow,
		onchange: null,
		addListener: () => {},
		removeListener: () => {},
	} );
	vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) =>
		query === media.media ? ( media as MediaQueryList ) : matchMedia( query )
	);
	return ( matches: boolean ) =>
		act( () => {
			media.matches = matches;
			media.dispatchEvent( new Event( 'change' ) );
		} );
}

it( 'uses one preview history across tools and chat on mobile', async () => {
	const resize = mockWorkspaceWidth();
	const { user, connector } = await setup();
	const address = () => screen.getByRole< HTMLInputElement >( 'textbox', { name: 'Address' } );
	const step = ( name: string ) =>
		user.click(
			within( screen.getByRole( 'toolbar', { name: 'Preview browser controls' } ) ).getByRole(
				'button',
				{ name }
			)
		);
	const tool = async ( name: string ) => {
		await user.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
		if ( name !== 'Open Admin' )
			await user.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name } ) );
	};
	await user.clear( address() );
	await user.type( address(), '/about/{Enter}' );
	const about = 'http://localhost:9010/about/';
	expect( address() ).toHaveValue( about );
	await tool( 'Email log' );
	expect( address() ).toHaveValue( 'Email log' );
	await user.click( screen.getByRole( 'tab', { name: 'Chat' } ) );
	await user.click( screen.getByRole( 'tab', { name: 'Preview' } ) );
	expect( address() ).toHaveValue( 'Email log' );
	await step( 'Back' );
	expect( address() ).toHaveValue( about );
	await step( 'Forward' );
	expect( address() ).toHaveValue( 'Email log' );
	await step( 'Back' );
	await tool( 'Database' );
	expect( screen.getByRole( 'button', { name: 'Forward', hidden: true } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	expect( address().value ).toContain( '/phpmyadmin/' );
	await tool( 'Open Admin' );
	expect( connector.openSiteUrl ).not.toHaveBeenCalled();
	expect( address().value ).toContain( '/studio-auto-login' );
	await step( 'Back' );
	expect( address().value ).toContain( '/phpmyadmin/' );
	await step( 'Back' );
	expect( address() ).toHaveValue( about );
	resize( false );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
} );

it( 'reuses the selected desktop tab for preview links at phone width', async () => {
	const resize = mockWorkspaceWidth( false );
	await setup();
	const first = activePreview( 'iframe' );
	await newBrowserTab();
	resize( true );
	expect( screen.queryByRole( 'button', { name: 'New tab' } ) ).not.toBeInTheDocument();
	expect( document.querySelector( '[data-preview-tabs]' ) ).toBeNull();
	expect( fireEvent.keyDown( document, { key: 't', code: 'KeyT', metaKey: true } ) ).toBe( true );
	const frame = activePreview( 'iframe' ) as HTMLIFrameElement;
	const post = vi.spyOn( frame.contentWindow!, 'postMessage' );
	fireEvent.load( frame );
	const [ init ] = post.mock.calls.find(
		( [ message ] ) => message.type === 'studio:preview-shortcuts:init'
	)!;
	const origin = new URL( frame.src ).origin;
	const url = origin + '/contact/';
	fireEvent(
		window,
		new MessageEvent( 'message', {
			source: frame.contentWindow,
			origin,
			data: { type: 'studio:preview:open-link', navigationId: init.navigationId, url },
		} )
	);
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue( url );
	resize( false );
	const tabs = screen.getAllByRole( 'tab' );
	expect( tabs ).toHaveLength( 2 );
	expect( tabs[ 1 ] ).toHaveAttribute( 'aria-selected', 'true' );
	expect( activePreview( 'iframe' ) ).toHaveAttribute( 'src', url );
	fireEvent.click( tabs[ 0 ] );
	expect( activePreview( 'iframe' ) ).toBe( first );
} );

it( 'opens a chat tool link in place and returns to the previous page on mobile', async () => {
	const resize = mockWorkspaceWidth();
	const { user } = setupToolLink();
	const chat = await screen.findByRole( 'tab', { name: 'Chat' } );
	await user.click( chat );
	await user.click( await screen.findByRole( 'button', { name: 'Open Design System' } ) );
	expect( screen.getByRole( 'tab', { name: 'Preview', selected: true } ) ).toBeVisible();
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue( 'Design System' );
	await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue(
		'http://localhost:9010'
	);
	resize( false );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
} );
