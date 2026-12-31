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

async function openDeleteDialog() {
	const group = await screen.findByRole( 'group', { name: 'Your data' } );
	fireEvent.click( within( group ).getByRole( 'button', { name: 'Delete' } ) );
	const dialog = await screen.findByRole( 'alertdialog', { name: 'Delete your data?' } );
	await waitFor( () =>
		expect( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) ).toHaveFocus()
	);
	return { group, dialog };
}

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
	expect( within( group ).getByRole( 'button', { name: 'Delete' } ) ).toBeVisible();
	expect( within( group ).queryByRole( 'button', { name: 'Delete…' } ) ).not.toBeInTheDocument();
	fireEvent.click( within( group ).getByRole( 'button', { name: 'Export' } ) );
	await waitFor( () => expect( methods.exportAccountData ).toHaveBeenCalledTimes( 1 ) );

	methods.exportAccountData.mockRejectedValueOnce( new Error( 'offline' ) );
	fireEvent.click( within( group ).getByRole( 'button', { name: 'Export' } ) );
	expect( await within( group ).findByText( 'Couldn’t export your data' ) ).toBeVisible();
	expect(
		within( group ).queryByText( 'Couldn’t export your data. Try again.' )
	).not.toBeInTheDocument();
} );

it( 'deletes the data only once confirmed, and keeps the dialog open on a failure', async () => {
	const methods = accountData();
	methods.deleteAccountData.mockRejectedValueOnce(
		new Error( 'Something went wrong. Try again.' )
	);
	await setup( methods );
	const { dialog } = await openDeleteDialog();
	expect( methods.deleteAccountData ).not.toHaveBeenCalled();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	expect( await within( dialog ).findByText( 'Couldn’t delete your data' ) ).toBeVisible();
	expect(
		within( dialog ).queryByText( 'Something went wrong. Try again.' )
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'dialog', { name: 'Couldn’t delete your data' } )
	).not.toBeInTheDocument();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () => expect( methods.deleteAccountData ).toHaveBeenCalledTimes( 2 ) );
} );

it( 'explains a known refusal in the open dialog', async () => {
	const methods = accountData();
	methods.deleteAccountData.mockRejectedValueOnce(
		new Error( 'Stop the chats that are running, then try again.' )
	);
	await setup( methods );
	const { dialog } = await openDeleteDialog();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	expect( await within( dialog ).findByText( 'Couldn’t delete your data' ) ).toBeVisible();
	expect( within( dialog ).getByText( 'A chat is still running' ) ).toBeVisible();
	expect(
		within( dialog ).queryByText( 'Stop the chats that are running, then try again.' )
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'dialog', { name: 'Couldn’t delete your data' } )
	).not.toBeInTheDocument();
} );

it( 'reports a failure once when the dialog was closed mid-delete', async () => {
	const methods = accountData();
	let rejectDelete: ( error: Error ) => void = () => {};
	methods.deleteAccountData.mockImplementationOnce(
		() =>
			new Promise( ( _resolve, reject ) => {
				rejectDelete = reject;
			} )
	);
	await setup( methods );
	const { dialog } = await openDeleteDialog();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () => expect( methods.deleteAccountData ).toHaveBeenCalledTimes( 1 ) );
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Close' } ) );
	await waitFor( () =>
		expect(
			screen.queryByRole( 'alertdialog', { name: 'Delete your data?' } )
		).not.toBeInTheDocument()
	);

	rejectDelete( new Error( 'Something went wrong. Try again.' ) );
	const notice = await screen.findByRole( 'dialog', { name: 'Couldn’t delete your data' } );
	expect( notice ).toBeVisible();
	expect( screen.getAllByRole( 'dialog', { name: 'Couldn’t delete your data' } ) ).toHaveLength(
		1
	);
	expect( screen.queryByText( 'Something went wrong. Try again.' ) ).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'alertdialog', { name: 'Delete your data?' } )
	).not.toBeInTheDocument();
} );

it( 'includes the known refusal in the notice after the dialog was closed', async () => {
	const methods = accountData();
	let rejectDelete: ( error: Error ) => void = () => {};
	methods.deleteAccountData.mockImplementationOnce(
		() =>
			new Promise( ( _resolve, reject ) => {
				rejectDelete = reject;
			} )
	);
	await setup( methods );
	const { dialog } = await openDeleteDialog();

	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () => expect( methods.deleteAccountData ).toHaveBeenCalledTimes( 1 ) );
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Close' } ) );
	await waitFor( () =>
		expect(
			screen.queryByRole( 'alertdialog', { name: 'Delete your data?' } )
		).not.toBeInTheDocument()
	);

	rejectDelete( new Error( 'Stop the chats that are running, then try again.' ) );
	const notice = await screen.findByRole( 'dialog', { name: 'Couldn’t delete your data' } );
	expect( within( notice ).getByText( /A chat is still running/ ) ).toBeVisible();
	expect( screen.getAllByRole( 'dialog', { name: 'Couldn’t delete your data' } ) ).toHaveLength(
		1
	);
} );
