import { deferred } from '@/test/deferred';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const site = makeSite( { id: 'one', name: 'My site', path: '/sites/my-site' } );

function setup() {
	const connector = createFakeConnector( {
		sites: [ site ],
		preferences: {
			sidebarSections: [ { id: 'clients', name: 'Clients', siteIds: [ 'one' ] } ],
		},
	} );
	return { ...renderApp( { connector, path: '/sites/one' } ), connector };
}

async function openRename() {
	const view = setup();
	const clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
	fireEvent.click( clients.getByRole( 'button', { name: 'Options for Clients' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Rename' } ) );
	const input = await screen.findByRole( 'textbox', { name: 'Section name' } );
	return { ...view, input };
}

it( 'keeps a failed section rename editable without a toast while the dialog is open', async () => {
	const { connector, user, input } = await openRename();
	expect( input ).toHaveValue( 'Clients' );
	connector.setUserPreferences.mockRejectedValueOnce( new Error( 'Disk is full.' ) );
	fireEvent.change( input, { target: { value: 'Customers' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	const alert = await screen.findByRole( 'alert' );
	expect( alert ).toHaveTextContent( 'Disk is full.' );
	expect( input ).toHaveValue( 'Customers' );
	expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
	expect( input ).toHaveAttribute( 'aria-describedby', alert.id );
	expect( screen.getByRole( 'dialog', { name: 'Rename section' } ) ).toBeVisible();
	expect( getVisibleToasts() ).toHaveLength( 0 );
	fireEvent.change( input, { target: { value: 'Customers 2' } } );
	expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	expect( input ).not.toHaveAttribute( 'aria-invalid' );
} );

it( 'toasts a section rename failure after the dialog is dismissed', async () => {
	const { connector, user, input } = await openRename();
	const gate = deferred< void >();
	connector.setUserPreferences.mockImplementationOnce( () => gate.promise );
	fireEvent.change( input, { target: { value: 'Customers' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( connector.setUserPreferences ).toHaveBeenCalled() );
	await user.keyboard( '{Escape}' );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: 'Rename section' } ) ).not.toBeInTheDocument()
	);
	await act( async () => gate.reject( new Error( 'Disk is full.' ) ) );
	await waitFor( () =>
		expect( getVisibleToasts() ).toMatchObject( [
			{ title: 'Couldn’t save the sidebar', description: 'Disk is full.' },
		] )
	);
} );

it( 'still reports a duplicate section name inline', async () => {
	const connector = createFakeConnector( {
		sites: [ site ],
		preferences: {
			sidebarSections: [
				{ id: 'clients', name: 'Clients', siteIds: [ 'one' ] },
				{ id: 'archive', name: 'Archive', siteIds: [] },
			],
		},
	} );
	renderApp( { connector, path: '/sites/one' } );
	const clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
	fireEvent.click( clients.getByRole( 'button', { name: 'Options for Clients' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Rename' } ) );
	const input = await screen.findByRole( 'textbox', { name: 'Section name' } );
	fireEvent.change( input, { target: { value: 'Archive' } } );
	const alert = await screen.findByRole( 'alert' );
	expect( alert ).toHaveTextContent( 'A section with this name already exists.' );
	expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
	expect( input ).toHaveAttribute( 'aria-describedby', alert.id );
	expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
} );
