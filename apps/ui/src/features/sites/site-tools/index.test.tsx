import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { SiteToolLauncher } from './index';

async function setup( active = true, phpMyAdminSupported = true, staffAdmin?: string ) {
	const actions = {
		openBrowser: vi.fn(),
		openAdmin: vi.fn(),
		openStaffAdmin: vi.fn(),
		openDatabase: vi.fn(),
		openEmail: vi.fn(),
		openDesignSystem: vi.fn(),
		openTerminal: vi.fn(),
	};
	const site = makeSite( { running: false, phpMyAdminSupported, staffAdmin } );
	const view = renderWithProviders(
		<>
			<input aria-label="Chat" />
			<SiteToolLauncher site={ site } actions={ actions } active={ active } />
		</>,
		{ connector: createFakeConnector() }
	);
	await screen.findByRole( 'group', { name: 'Project tools' } );
	return { ...view, actions };
}

it( 'disables the external database tool, explains the alternative, and leaves D alone', async () => {
	const { actions } = await setup( true, false );
	const button = screen.getByRole( 'button', { name: 'Database D' } );
	expect( button ).toBeDisabled();
	expect( button ).toHaveAccessibleDescription( /separate database client for external MySQL/ );
	const event = new KeyboardEvent( 'keydown', { key: 'd', bubbles: true, cancelable: true } );
	document.body.dispatchEvent( event );
	expect( event.defaultPrevented ).toBe( false );
	expect( actions.openDatabase ).not.toHaveBeenCalled();
	fireEvent.click( button );
	expect( actions.openDatabase ).not.toHaveBeenCalled();
} );

it( 'opens tools without focusing the launcher and uses A for Admin', async () => {
	const { actions } = await setup();
	fireEvent.keyDown( document.body, { key: 'a' } );
	expect( actions.openAdmin ).toHaveBeenCalledOnce();
	expect( screen.getByRole( 'button', { name: 'Admin A' } ) ).toHaveAttribute(
		'aria-keyshortcuts',
		'A'
	);
	fireEvent.keyDown( document.body, { key: 'w' } );
	expect( actions.openAdmin ).toHaveBeenCalledOnce();
	fireEvent.keyDown( document.body, { key: 'B' } );
	expect( actions.openBrowser ).toHaveBeenCalledOnce();
} );

it( 'offers Staff admin only on sites with a staff account', async () => {
	const { actions, unmount } = await setup();
	expect( screen.queryByRole( 'button', { name: 'Staff admin F' } ) ).not.toBeInTheDocument();
	fireEvent.keyDown( document.body, { key: 'f' } );
	expect( actions.openStaffAdmin ).not.toHaveBeenCalled();
	unmount();
	const staff = await setup( true, true, 'staff' );
	fireEvent.keyDown( document.body, { key: 'f' } );
	expect( staff.actions.openStaffAdmin ).toHaveBeenCalledOnce();
} );

it( 'leaves typing, modified keys, repeats, and composition alone', async () => {
	const { actions } = await setup();
	fireEvent.keyDown( screen.getByRole( 'textbox', { name: 'Chat' } ), { key: 'a' } );
	for ( const options of [
		{ metaKey: true },
		{ ctrlKey: true },
		{ altKey: true },
		{ repeat: true },
		{ isComposing: true },
	] ) {
		fireEvent.keyDown( document.body, { key: 'a', ...options } );
	}
	expect( actions.openAdmin ).not.toHaveBeenCalled();
} );

it.each( [ 'menu', 'listbox', 'dialog' ] )( 'pauses behind an open %s', async ( role ) => {
	const { actions } = await setup();
	const popup = document.createElement( 'div' );
	popup.setAttribute( 'role', role );
	popup.setAttribute( 'data-open', '' );
	document.body.append( popup );
	try {
		fireEvent.keyDown( document.body, { key: 'b' } );
	} finally {
		popup.remove();
	}
	expect( actions.openBrowser ).not.toHaveBeenCalled();
	fireEvent.keyDown( document.body, { key: 'b' } );
	expect( actions.openBrowser ).toHaveBeenCalledOnce();
} );

it( 'does not intercept keys while its preview panel is hidden', async () => {
	const { actions } = await setup( false );
	fireEvent.keyDown( document.body, { key: 'b' } );
	expect( actions.openBrowser ).not.toHaveBeenCalled();
} );

it( 'ignores closed dialogs that stay mounted', async () => {
	const { actions } = await setup();
	const dialog = document.createElement( 'div' );
	dialog.setAttribute( 'role', 'dialog' );
	dialog.setAttribute( 'data-closed', '' );
	document.body.append( dialog );
	try {
		fireEvent.keyDown( document.body, { key: 'a' } );
	} finally {
		dialog.remove();
	}
	expect( actions.openAdmin ).toHaveBeenCalledOnce();
} );

it( 'hides an unreadable design system and its shortcut in the launcher', async () => {
	const queryClient = createTestQueryClient();
	const site = makeSite( { id: 'one', running: false } );
	const openDesignSystem = vi.fn();
	queryClient.setQueryData( [ 'site-design', 'one' ], {
		design: '---\ncolors:\n  primary: red\n---',
		themeJson: {},
	} );
	renderWithProviders(
		<SiteToolLauncher
			site={ site }
			actions={ {
				openBrowser: vi.fn(),
				openAdmin: vi.fn(),
				openStaffAdmin: vi.fn(),
				openDatabase: vi.fn(),
				openEmail: vi.fn(),
				openDesignSystem,
				openTerminal: vi.fn(),
			} }
		/>,
		{ queryClient }
	);
	await screen.findByRole( 'group', { name: 'Project tools' } );
	expect( screen.queryByRole( 'button', { name: 'Design System S' } ) ).not.toBeInTheDocument();
	fireEvent.keyDown( document.body, { key: 's' } );
	expect( openDesignSystem ).not.toHaveBeenCalled();
	await act( () =>
		queryClient.setQueryData( [ 'site-design', 'one' ], {
			design:
				'---\ncolors:\n  primary: "#c2552b"\n  background: "#ffffff"\ntypography:\n  body:\n    fontFamily: "Inter"\n---',
			themeJson: {},
		} )
	);
	await screen.findByRole( 'button', { name: 'Design System S' } );
} );

it( 'offers a live site’s dashboard unless its preview can’t sign in', async () => {
	const queryClient = createTestQueryClient();
	const actions = {
		openBrowser: vi.fn(),
		openAdmin: vi.fn(),
		openStaffAdmin: vi.fn(),
		openDatabase: vi.fn(),
		openEmail: vi.fn(),
		openDesignSystem: vi.fn(),
		openTerminal: vi.fn(),
	};
	renderWithProviders(
		<SiteToolLauncher site={ makeSite( { id: 'wpcom:456' } ) } actions={ actions } live />,
		{ queryClient }
	);
	expect( await screen.findByRole( 'button', { name: 'Admin A' } ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Database D' } ) ).not.toBeInTheDocument();
	queryClient.setQueryData( [ 'live-preview-session', 'wpcom:456' ], null );
	await waitFor( () =>
		expect( screen.queryByRole( 'button', { name: 'Admin A' } ) ).not.toBeInTheDocument()
	);
} );

it( 'offers the terminal only where the host has terminals and the experiment is on', async () => {
	const actions = {
		openBrowser: vi.fn(),
		openAdmin: vi.fn(),
		openStaffAdmin: vi.fn(),
		openDatabase: vi.fn(),
		openEmail: vi.fn(),
		openDesignSystem: vi.fn(),
		openTerminal: vi.fn(),
	};
	const terminals = {
		open: vi.fn(),
		snapshot: vi.fn(),
		write: vi.fn(),
		resize: vi.fn(),
		close: vi.fn(),
		look: vi.fn(),
		onEvent: () => () => {},
	};
	const on = { preferences: { experimentalFeatures: { terminal: true } } };
	const launcher = <SiteToolLauncher site={ makeSite( { running: true } ) } actions={ actions } />;

	const off = renderWithProviders( launcher, {
		connector: createFakeConnector( {}, { terminals } ),
	} );
	await screen.findByRole( 'button', { name: 'Email log E' } );
	expect( screen.queryByRole( 'button', { name: 'Terminal T' } ) ).not.toBeInTheDocument();
	fireEvent.keyDown( document.body, { key: 't' } );
	expect( actions.openTerminal ).not.toHaveBeenCalled();
	off.unmount();

	const noHost = renderWithProviders( launcher, { connector: createFakeConnector( on ) } );
	await screen.findByRole( 'button', { name: 'Email log E' } );
	expect( screen.queryByRole( 'button', { name: 'Terminal T' } ) ).not.toBeInTheDocument();
	noHost.unmount();

	renderWithProviders( launcher, { connector: createFakeConnector( on, { terminals } ) } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Terminal T' } ) );
	expect( actions.openTerminal ).toHaveBeenCalledOnce();
} );
