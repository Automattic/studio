import { act, fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { SiteToolLauncher } from './index';

async function setup( active = true, siteOverrides: Parameters< typeof makeSite >[ 0 ] = {} ) {
	const actions = {
		openFrontendApp: vi.fn(),
		openBrowser: vi.fn(),
		openAdmin: vi.fn(),
		openDatabase: vi.fn(),
		openEmail: vi.fn(),
		openDesignSystem: vi.fn(),
	};
	const site = makeSite( { running: false, ...siteOverrides } );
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
	const { actions } = await setup( true, { phpMyAdminSupported: false } );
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
				openFrontendApp: vi.fn(),
				openBrowser: vi.fn(),
				openAdmin: vi.fn(),
				openDatabase: vi.fn(),
				openEmail: vi.fn(),
				openDesignSystem,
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

it( 'offers the frontend app, with WordPress beside it, only for a headless site', async () => {
	const { actions } = await setup( true, {
		running: true,
		frontend: { path: '/sites/one/frontend', kind: 'static', framework: 'static', port: 3999 },
	} );
	expect( screen.getByRole( 'button', { name: 'Frontend app F' } ) ).toHaveAttribute(
		'aria-keyshortcuts',
		'F'
	);
	expect( screen.getByRole( 'button', { name: 'WordPress B' } ) ).toBeVisible();
	fireEvent.keyDown( document.body, { key: 'f' } );
	expect( actions.openFrontendApp ).toHaveBeenCalledOnce();
	fireEvent.keyDown( document.body, { key: 'b' } );
	expect( actions.openBrowser ).toHaveBeenCalledOnce();
} );

it( 'starts a stopped headless site from its frontend app and keeps WordPress beside it', async () => {
	const { actions } = await setup( true, {
		frontend: { path: '/sites/one/frontend', kind: 'static', framework: 'static', port: 3999 },
	} );
	expect( screen.queryByRole( 'button', { name: 'Frontend app F' } ) ).not.toBeInTheDocument();
	expect( screen.getByRole( 'button', { name: 'WordPress B' } ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'button', { name: 'Start site F' } ) );
	expect( actions.openFrontendApp ).toHaveBeenCalledOnce();
} );

it( 'keeps the frontend app out of a classic site’s tools', async () => {
	const { actions } = await setup( true, { running: true } );
	expect( screen.queryByRole( 'button', { name: 'Frontend app F' } ) ).not.toBeInTheDocument();
	expect( screen.getByRole( 'button', { name: 'Browser B' } ) ).toBeVisible();
	fireEvent.keyDown( document.body, { key: 'f' } );
	expect( actions.openFrontendApp ).not.toHaveBeenCalled();
} );
