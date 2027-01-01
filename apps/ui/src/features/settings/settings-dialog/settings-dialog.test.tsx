import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const mac = () => /Mac|iPhone|iPad/.test( navigator.platform );
const primary = () => ( { metaKey: mac(), ctrlKey: ! mac() } );

afterEach( () => {
	act( () => setCommandPaletteOpen( false ) );
} );

async function renderDialog( section = 'general' ) {
	const view = renderApp( {
		connector: createFakeConnector( { sites: [ makeSite( { id: 'one', name: 'Example' } ) ] } ),
		path: `/sites/one?settings=${ section }`,
	} );
	const site = await screen.findByRole( 'tab', { name: 'Site' } );
	await waitFor( () => expect( site ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
	return view;
}

describe( 'Shared settings dialog', () => {
	it( 'keeps one modal and the same frame while switching scopes and traversing history', async () => {
		await renderDialog();
		const dialog = screen.getByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Site' } ) );
		expect( await screen.findByRole( 'heading', { name: 'General' } ) ).toBeVisible();
		expect( screen.getAllByRole( 'dialog', { name: 'Settings' } ) ).toEqual( [ dialog ] );
		fireEvent.click(
			within( screen.getByRole( 'tabpanel' ) ).getByRole( 'button', { name: 'Back in settings' } )
		);
		expect( await screen.findByRole( 'heading', { name: 'General' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'Forward in settings' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( dialog, { key: ']', ...primary() } );
		expect( await screen.findByRole( 'heading', { name: 'General' } ) ).toBeVisible();
		expect( screen.getAllByRole( 'dialog', { name: 'Settings' } ) ).toEqual( [ dialog ] );
	} );

	it( 'reuses the open dialog when the app menu opens Settings again', async () => {
		const { connector, history } = renderApp( {
			connector: createFakeConnector( { sites: [ makeSite( { id: 'one', name: 'Example' } ) ] } ),
			path: '/sites/one',
		} );
		await screen.findByRole( 'group', { name: 'Sites' } );
		act( () => connector.emit( 'onOpenSettings', {} ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( within( dialog ).getByRole( 'tab', { name: 'Appearance' } ) );
		expect( await screen.findByRole( 'heading', { name: 'Appearance' } ) ).toBeVisible();

		act( () => connector.emit( 'onOpenSettings', {} ) );
		expect( await screen.findByRole( 'heading', { name: 'General' } ) ).toBeVisible();
		expect( screen.getAllByRole( 'dialog', { name: 'Settings' } ) ).toEqual( [ dialog ] );

		fireEvent.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument()
		);
		act( () => history.back() );
		await waitFor( () => expect( history.location.search ).toBe( '' ) );
		expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument();
	} );

	it( 'opens the command palette through the Settings guard when clean', async () => {
		await renderDialog();
		const dialog = screen.getByRole( 'dialog', { name: 'Settings' } );
		fireEvent.keyDown( within( dialog ).getByRole( 'combobox', { name: 'Search settings' } ), {
			key: 'k',
			code: 'KeyK',
			...primary(),
		} );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument()
		);
		expect( await screen.findByRole( 'dialog', { name: 'Command palette' } ) ).toBeVisible();
	} );

	it.each( [ 'section tab', 'search result', 'settings history' ] )(
		'guards a skill draft when navigating via %s',
		async ( source ) => {
			await renderDialog();
			fireEvent.click( screen.getByRole( 'tab', { name: 'Skills' } ) );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Add skill' } ) );
			fireEvent.change( screen.getByRole( 'textbox', { name: 'Name' } ), {
				target: { value: 'Seasonal lookbook' },
			} );
			const leave = () => {
				if ( source === 'section tab' ) {
					fireEvent.click( screen.getByRole( 'tab', { name: 'General' } ) );
				} else if ( source === 'search result' ) {
					const search = screen.getByRole( 'combobox', { name: 'Search settings' } );
					fireEvent.change( search, { target: { value: 'Language' } } );
					fireEvent.keyDown( search, { key: 'Enter' } );
				} else {
					fireEvent.click( screen.getByRole( 'button', { name: 'Back in settings' } ) );
				}
			};
			leave();
			const confirmation = await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } );
			fireEvent.click( within( confirmation ).getByRole( 'button', { name: 'Cancel' } ) );
			expect( await screen.findByRole( 'textbox', { name: 'Name' } ) ).toHaveValue(
				'Seasonal lookbook'
			);
			leave();
			fireEvent.click(
				within( await screen.findByRole( 'alertdialog' ) ).getByRole( 'button', {
					name: 'Discard changes',
				} )
			);
			expect( await screen.findByRole( 'heading', { name: 'General' } ) ).toBeVisible();
			expect( screen.queryByRole( 'form', { name: 'New skill' } ) ).not.toBeInTheDocument();
		}
	);
} );
