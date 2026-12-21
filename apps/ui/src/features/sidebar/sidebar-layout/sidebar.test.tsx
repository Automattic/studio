import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { resetLocaleData, setLocaleData } from '@wordpress/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetPanelLayout, SIDEBAR_PANEL_STORAGE_KEY } from '@/data/resizable-panels';
import { SessionUIProvider } from '@/data/use-session-ui';
import { HeaderSidebarToggle } from '@/features/sidebar/sidebar-toggle';
import { composerText, setComposerText } from '@/test/composer-input';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp, renderWithProviders } from '@/test/render';
import styles from './style.module.css';
import { SidebarLayout } from './index';

const originalWidth = window.innerWidth;

function resize( width: number ) {
	act( () => {
		Object.defineProperty( window, 'innerWidth', { configurable: true, value: width } );
		window.dispatchEvent( new Event( 'resize' ) );
	} );
}

async function setup( connector = createFakeConnector( { sites: [ makeSite() ] } ) ) {
	const view = renderWithProviders(
		<SessionUIProvider>
			<SidebarLayout>
				<HeaderSidebarToggle />
			</SidebarLayout>
		</SessionUIProvider>,
		{ connector }
	);
	await screen.findAllByRole( 'button', { name: /^(Show|Hide) sidebar$/ } );
	return view;
}

const toggle = () =>
	within( screen.getByRole( 'main' ) ).getByRole( 'button', { name: /^(Show|Hide) sidebar$/ } );
const handle = () => screen.getByRole( 'separator', { name: 'Resize sidebar' } );

beforeEach( () => {
	localStorage.clear();
	resize( 1280 );
} );
afterEach( () => {
	resize( originalWidth );
	resetLocaleData();
} );

describe( 'resizable sidebar', () => {
	it( 'shows the hosted app name without an icon only while the sidebar is docked', async () => {
		const { container } = await setup(
			createFakeConnector( { sites: [ makeSite() ] }, { capabilities: { localMachine: false } } )
		);
		const icon = () => screen.queryByRole( 'img', { name: 'WordPress Studio' } );
		expect( icon() ).not.toBeInTheDocument();
		const brand = screen.getByText( 'WordPress Studio' );
		expect( brand ).toBeVisible();
		expect( within( brand ).queryByAltText( '' ) ).not.toBeInTheDocument();
		fireEvent.click( toggle() );
		expect( screen.queryByText( 'WordPress Studio' ) ).not.toBeInTheDocument();
		expect( icon() ).not.toBeInTheDocument();
		expect( container.querySelector( `.${ styles.sidebarEdge }` ) ).toBeNull();
		resize( 800 );
		expect( container.querySelector( `.${ styles.sidebarEdge }` ) ).toBeNull();
		fireEvent.click( toggle() );
		expect( screen.getByRole( 'dialog', { name: 'Sidebar' } ) ).toHaveAttribute( 'data-open' );
		expect( icon() ).not.toBeInTheDocument();
	} );

	it( 'opens the narrow sidebar instantly from the keyboard and animates the next click', async () => {
		resize( 800 );
		const { connector } = await setup();
		act( () => connector.emit( 'onToggleSidebar' ) );
		const flyout = screen.getByRole( 'dialog', { name: 'Sidebar' } );
		expect( flyout ).toHaveAttribute( 'data-instant', 'true' );

		fireEvent.keyDown( flyout, { key: 'Escape' } );
		await waitFor( () => expect( flyout ).not.toBeInTheDocument() );
		fireEvent.click( toggle(), { detail: 1 } );
		expect( screen.getByRole( 'dialog', { name: 'Sidebar' } ) ).not.toHaveAttribute(
			'data-instant'
		);
	} );

	it.each( [ 'ltr', 'rtl' ] )(
		'keeps the native window buttons fixed in %s',
		async ( direction ) => {
			setLocaleData( { 'text direction\u0004ltr': [ direction ] } );
			const connector = createFakeConnector(
				{ sites: [ makeSite() ] },
				{ reservesTrafficLightSpace: true }
			);
			const { unmount } = await setup( connector );
			expect( screen.queryByRole( 'img', { name: 'WordPress Studio' } ) ).not.toBeInTheDocument();
			expect( connector.setTrafficLightState ).toHaveBeenLastCalledWith( true );

			fireEvent.click( toggle() );
			resize( 800 );
			fireEvent.click( toggle() );
			const flyout = screen.getByRole( 'dialog', { name: 'Sidebar' } );
			fireEvent( flyout, new Event( 'transitionrun' ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'Close sidebar' } ) );
			expect( connector.setTrafficLightState.mock.calls ).toEqual( [ [ true ], [ true ] ] );

			unmount();
			expect( connector.setTrafficLightState ).toHaveBeenLastCalledWith( false );
		}
	);

	it( 'restores the window buttons after leaving fullscreen with the sidebar collapsed', async () => {
		const connector = createFakeConnector(
			{ sites: [ makeSite() ] },
			{ reservesTrafficLightSpace: true }
		);
		await setup( connector );
		act( () => connector.emit( 'onFullscreenChange', true ) );
		fireEvent.click( toggle() );
		connector.setTrafficLightState.mockClear();
		act( () => connector.emit( 'onFullscreenChange', false ) );
		expect( connector.setTrafficLightState ).toHaveBeenCalledExactlyOnceWith( true );
	} );

	it( 'resizes with the keyboard, clamps bounds, and persists its width', async () => {
		const { unmount } = await setup();
		expect( handle() ).toHaveAttribute( 'aria-valuemin', '260' );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '260' );
		fireEvent.keyDown( handle(), { key: 'ArrowRight' } );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '276' );
		unmount();
		await setup();
		const restored = handle();
		expect( restored ).toHaveAttribute( 'aria-valuenow', '276' );
		fireEvent.keyDown( restored, { key: 'Home' } );
		fireEvent.keyDown( restored, { key: 'ArrowLeft' } );
		expect( restored ).toHaveAttribute( 'aria-valuenow', '260' );
		fireEvent.keyDown( restored, { key: 'ArrowRight', shiftKey: true } );
		expect( restored ).toHaveAttribute( 'aria-valuenow', '300' );
		fireEvent.keyDown( restored, { key: 'End' } );
		expect( restored ).toHaveAttribute( 'aria-valuenow', '320' );
	} );

	it.each( [
		{ stored: null, expected: '260' },
		{ stored: '240', expected: '260' },
		{ stored: '288', expected: '288' },
	] )(
		'restores the preferred $expected px width after narrowing the window',
		async ( { stored, expected } ) => {
			if ( stored ) localStorage.setItem( SIDEBAR_PANEL_STORAGE_KEY, stored );
			await setup();
			expect( handle() ).toHaveAttribute( 'aria-valuenow', expected );
			resize( 800 );
			fireEvent.click( toggle() );
			expect( screen.getByRole( 'dialog', { name: 'Sidebar' } ) ).toBeInTheDocument();
			resize( 1280 );
			fireEvent.click( toggle() );
			expect( handle() ).toHaveAttribute( 'aria-valuenow', expected );
			expect( localStorage.getItem( SIDEBAR_PANEL_STORAGE_KEY ) ).toBe( stored );
		}
	);

	it( 'uses the default width after starting in a narrow window', async () => {
		resize( 800 );
		await setup();
		resize( 1280 );
		fireEvent.click( toggle() );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '260' );
	} );

	it( 'closes on a double-click and keeps its width when reopened', async () => {
		await setup();
		fireEvent.keyDown( handle(), { key: 'ArrowRight' } );
		fireEvent.mouseDown( handle(), { detail: 2 } );
		expect( screen.queryByRole( 'separator', { name: 'Resize sidebar' } ) ).not.toBeInTheDocument();
		fireEvent.click( toggle() );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '276' );
	} );

	it( 'keeps the workspace toggle focused when collapsing and reopening the sidebar', async () => {
		await setup();
		const button = toggle();
		button.focus();
		fireEvent.click( button );
		expect( button ).toHaveAccessibleName( 'Show sidebar' );
		expect( button ).toHaveFocus();
		fireEvent.click( button );
		expect( button ).toHaveAccessibleName( 'Hide sidebar' );
		expect( button ).toHaveFocus();
		expect( handle() ).toBeInTheDocument();
	} );

	it( 'stays collapsed across restarts until the interface is reset', async () => {
		const { unmount } = await setup();
		fireEvent.keyDown( handle(), { key: 'ArrowRight' } );
		fireEvent.click( toggle() );
		unmount();
		await setup();
		expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
		act( () => resetPanelLayout() );
		expect( toggle() ).toHaveAccessibleName( 'Hide sidebar' );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '260' );
	} );

	it( 'retains width but resets scroll after collapsing and reopening', async () => {
		await setup();
		fireEvent.mouseDown( handle(), { button: 0, clientX: 260 } );
		fireEvent.mouseUp( document, { clientX: 320 } );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '320' );
		const sidebar = screen
			.getByRole( 'complementary', { name: '' } )
			.querySelector( `.${ styles.sidebarScroll }` )!;
		sidebar.scrollTop = 120;
		fireEvent.click( toggle() );
		expect( screen.queryByRole( 'separator', { name: 'Resize sidebar' } ) ).not.toBeInTheDocument();
		fireEvent.click( toggle() );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '320' );
		expect( sidebar.scrollTop ).toBe( 0 );
	} );

	it( 'only settles a drag release and cancels it when toggled', async () => {
		await setup();
		const root = screen.getByRole( 'main' ).parentElement!;
		fireEvent.mouseDown( handle(), { button: 0, clientX: 260 } );
		expect( root ).not.toHaveAttribute( 'data-sidebar-settling' );
		fireEvent.mouseUp( document, { clientX: 80 } );
		expect( root ).toHaveAttribute( 'data-sidebar-settling' );
		fireEvent.click( toggle() );
		expect( root ).not.toHaveAttribute( 'data-sidebar-settling' );
		fireEvent.click( toggle() );
		expect( root ).not.toHaveAttribute( 'data-sidebar-settling' );
	} );

	it( 'clamps a drag to the maximum and ignores non-primary buttons', async () => {
		await setup();
		fireEvent.mouseDown( handle(), { button: 2, clientX: 260 } );
		fireEvent.mouseUp( document, { clientX: 900 } );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '260' );
		expect( localStorage.getItem( SIDEBAR_PANEL_STORAGE_KEY ) ).toBeNull();
		fireEvent.mouseDown( handle(), { button: 0, clientX: 260 } );
		fireEvent.mouseUp( document, { clientX: 900 } );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '320' );
	} );

	it( 'mirrors the drag and arrow-key direction in RTL', async () => {
		resize( 1440 );
		setLocaleData( { 'text direction\u0004ltr': [ 'rtl' ] } );
		await setup();
		fireEvent.mouseDown( handle(), { button: 0, clientX: 500 } );
		fireEvent.mouseUp( document, { clientX: 460 } );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '300' );
		fireEvent.keyDown( handle(), { key: 'ArrowLeft' } );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '316' );
	} );
} );

describe( 'panel visibility', () => {
	it.each( [ false, true ] )(
		'reopens the sidebar when the panel closes (sidebar hidden first: %s)',
		async ( hideFirst ) => {
			const site = makeSite( { running: false } );
			renderApp( {
				connector: createFakeConnector( { sites: [ site ] } ),
				path: `/sites/${ site.id }/new`,
			} );
			const showPanel = await screen.findByRole( 'button', { name: 'Show panel' } );
			if ( hideFirst ) fireEvent.click( toggle() );
			fireEvent.click( showPanel );
			expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
			expect( handle() ).toBeInTheDocument();
			fireEvent.click( toggle() );
			expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
		}
	);

	it( 'keeps the sidebar unpinned when the panel closes in a narrow window', async () => {
		resize( 800 );
		const site = makeSite( { running: true } );
		renderApp( {
			connector: createFakeConnector( { sites: [ site ] } ),
			path: `/sites/${ site.id }/new`,
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Hide panel' } ) );
		expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
		resize( 1280 );
		expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
	} );
} );

describe( 'overlay sidebar', () => {
	it.each( [ false, true ] )(
		'does not pin on widening with the panel open: %s',
		async ( openPanel ) => {
			await setup();
			expect( handle() ).toBeInTheDocument();
			resize( 800 );
			if ( openPanel ) fireEvent.click( toggle() );
			resize( 1280 );
			expect(
				screen.queryByRole( 'separator', { name: 'Resize sidebar' } )
			).not.toBeInTheDocument();
			expect( !! screen.queryByRole( 'dialog', { name: 'Sidebar' } ) ).toBe( openPanel );
			fireEvent.click( toggle() );
			expect( handle() ).toBeInTheDocument();
		}
	);

	it( 'overlays the content below the docking width', async () => {
		resize( 979 );
		await setup();
		expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
		fireEvent.click( toggle() );
		expect( screen.queryByRole( 'separator', { name: 'Resize sidebar' } ) ).not.toBeInTheDocument();
		resize( 980 );
		expect( screen.queryByRole( 'separator', { name: 'Resize sidebar' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'dialog', { name: 'Sidebar' } ) ).toBeInTheDocument();
		fireEvent.click( toggle() );
		expect( handle() ).toHaveAttribute( 'aria-valuenow', '260' );
		resize( 979 );
		expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
	} );

	it( 'dismisses the nested menu and its trigger tooltip before the overlay, then restores focus to the toggle', async () => {
		resize( 800 );
		const { user } = await setup();
		fireEvent.click( toggle() );
		const sidebarFlyout = within( await screen.findByRole( 'dialog', { name: 'Sidebar' } ) );
		const account = await sidebarFlyout.findByRole( 'button', { name: 'Test User' } );
		account.focus();
		await user.keyboard( '{Enter}' );
		await screen.findByRole( 'menu' );
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument() );
		await waitFor( () => expect( account ).toHaveFocus() );
		await screen.findByText( 'Test User', { selector: '[data-slot=tooltip-content]' } );
		await user.keyboard( '{Escape}' );
		await waitFor( () =>
			expect(
				screen.queryByText( 'Test User', { selector: '[data-slot=tooltip-content]' } )
			).not.toBeInTheDocument()
		);
		expect( screen.getByRole( 'button', { name: 'Close sidebar' } ) ).toBeInTheDocument();
		await user.keyboard( '{Escape}' );
		await waitFor( () =>
			expect( screen.queryByRole( 'button', { name: 'Close sidebar' } ) ).not.toBeInTheDocument()
		);
		await waitFor( () => expect( toggle() ).toHaveFocus() );
	} );

	it( 'keeps keyboard focus in the new or existing draft after choosing New chat', async () => {
		resize( 800 );
		const site = makeSite();
		const summary = makeSession( { ownerSiteId: site.id, title: 'First chat' } );
		const { user } = renderApp( {
			connector: createFakeConnector( { sites: [ site ], sessions: [ { summary, entries: [] } ] } ),
			path: `/sessions/${ summary.id }`,
		} );
		const openFromRecent = async () => {
			await user.click( await screen.findByRole( 'button', { name: 'Show sidebar' } ) );
			const sidebar = within( await screen.findByRole( 'dialog', { name: 'Sidebar' } ) );
			await user.click( await sidebar.findByRole( 'button', { name: 'New chat in My site' } ) );
			await waitFor( () =>
				expect( screen.queryByRole( 'dialog', { name: 'Sidebar' } ) ).not.toBeInTheDocument()
			);
			const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
			await waitFor( () => expect( input ).toHaveFocus() );
			return input;
		};
		setComposerText( await openFromRecent(), 'Keep this draft' );
		expect( composerText( await openFromRecent() ) ).toBe( 'Keep this draft' );
	} );

	it( 'focuses its first item on open and stays open after toggling a site', async () => {
		resize( 800 );
		renderApp( {
			connector: createFakeConnector( { sites: [ makeSite( { name: 'My site' } ) ] } ),
			path: '/sites/site-1',
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Show sidebar' } ) );
		await waitFor( () => expect( document.activeElement?.closest( 'aside' ) ).not.toBeNull() );
		const sidebar = document.activeElement?.closest( 'aside' ) as HTMLElement;
		expect( sidebar ).toContainElement(
			within( screen.getByRole( 'dialog', { name: 'Sidebar' } ) ).getByRole( 'button', {
				name: 'Test User',
			} )
		);
		fireEvent.click( await within( sidebar ).findByRole( 'button', { name: /^My site/ } ) );
		expect( screen.getByRole( 'button', { name: 'Close sidebar' } ) ).toBeInTheDocument();
	} );

	it( 'does not replace a saved closed preference when opened with the keyboard', async () => {
		localStorage.setItem( 'studio-ui-sidebar-collapsed', 'true' );
		resize( 800 );
		const { connector } = await setup();
		act( () => connector.emit( 'onToggleSidebar' ) );
		expect( screen.getByRole( 'button', { name: 'Close sidebar' } ) ).toBeInTheDocument();
		await waitFor( () => expect( document.activeElement?.closest( 'aside' ) ).not.toBeNull() );
		resize( 1440 );
		expect( toggle() ).toHaveAccessibleName( 'Show sidebar' );
		expect( localStorage.getItem( 'studio-ui-sidebar-collapsed' ) ).toBe( 'true' );
	} );
} );
