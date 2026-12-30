import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetAppMessagesForTests } from '@/data/app-messages';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { ConnectorOverrides } from '@/test/in-memory-connector';

beforeEach( () => {
	resetAppMessagesForTests();
	localStorage.clear();
} );

async function setup( overrides: ConnectorOverrides = {}, signedIn = true ) {
	const connector = createFakeConnector(
		{ sites: [ makeSite( { id: 'one' } ) ], ...( signedIn ? {} : { user: null } ) },
		overrides
	);
	renderApp( { connector, path: '/sites/one?settings=general' } );
	await screen.findByRole( 'group', { name: 'Account' } );
	return connector;
}

const accountData = () => ( {
	exportAccountData: vi.fn( async () => {} ),
	deleteAccountData: vi.fn( async () => {} ),
} );

it( 'leaves the rows out where the host keeps no data of its own', async () => {
	await setup();
	expect( screen.queryByRole( 'group', { name: 'Your data' } ) ).not.toBeInTheDocument();
} );

it( 'leaves the rows out when signed out', async () => {
	await setup( accountData(), false );
	expect( screen.queryByRole( 'group', { name: 'Your data' } ) ).not.toBeInTheDocument();
} );

it( 'exports the data, and says so when it can’t', async () => {
	const methods = accountData();
	await setup( methods );
	const group = await screen.findByRole( 'group', { name: 'Your data' } );
	fireEvent.click( within( group ).getByRole( 'button', { name: 'Export' } ) );
	await waitFor( () => expect( methods.exportAccountData ).toHaveBeenCalledTimes( 1 ) );

	methods.exportAccountData.mockRejectedValueOnce( new Error( 'offline' ) );
	fireEvent.click( within( group ).getByRole( 'button', { name: 'Export' } ) );
	expect(
		await within( group ).findByText( 'Couldn’t export your data. Try again.' )
	).toBeVisible();
} );

it( 'deletes the data only once confirmed, and keeps the dialog open on a failure', async () => {
	const methods = accountData();
	methods.deleteAccountData.mockRejectedValueOnce(
		new Error( 'Something went wrong. Try again.' )
	);
	await setup( methods );
	const group = await screen.findByRole( 'group', { name: 'Your data' } );
	fireEvent.click( within( group ).getByRole( 'button', { name: 'Delete…' } ) );
	const dialog = await screen.findByRole( 'alertdialog', { name: 'Delete your data?' } );
	await waitFor( () =>
		expect( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) ).toHaveFocus()
	);
	expect( methods.deleteAccountData ).not.toHaveBeenCalled();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	expect( await within( dialog ).findByText( 'Couldn’t delete your data' ) ).toBeVisible();
	expect( within( dialog ).getByText( 'Something went wrong. Try again.' ) ).toBeVisible();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () => expect( methods.deleteAccountData ).toHaveBeenCalledTimes( 2 ) );
} );
