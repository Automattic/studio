import { deferred } from '@/test/deferred';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { blueprintLibraryResponse } from '@/test/blueprint-library';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const bakery = {
	id: 7,
	name: 'Bakery',
	url: 'https://bakery.example',
	syncSupport: 'syncable',
	inSidebar: true,
};

function liveConnector() {
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url ) =>
			blueprintLibraryResponse( url, [
				{
					slug: 'photography-portfolio',
					title: 'Portfolio',
					excerpt: 'A portfolio',
					image: 'https://example.test/portfolio.jpg',
					playground_url: 'https://playground.test/portfolio',
					bundle_url: 'https://example.test/portfolio.zip',
					blueprint: { meta: { categories: [ 'Portfolio', 'Studio' ] }, steps: [] },
				},
			] )
		)
	);
	return createFakeConnector(
		{ user: TEST_USER },
		{
			capabilities: { localMachine: false, remoteChats: true },
			listAccountSites: async ( provider ) =>
				provider === 'wpcom' ? ( [ bakery ] as never ) : [],
		}
	);
}

afterEach( () => vi.unstubAllGlobals() );

async function openRename() {
	const connector = liveConnector();
	const { user } = renderApp( { connector, path: '/sites/wpcom:7/new' } );
	await user.click( await screen.findByRole( 'button', { name: 'Actions for Bakery' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: /^Rename/ } ) );
	const input = await screen.findByRole( 'textbox', { name: 'Site name' } );
	return { connector, user, input };
}

it( 'keeps a failed live site rename editable without a toast while the dialog is open', async () => {
	const { connector, user, input } = await openRename();
	expect( input ).toHaveValue( 'Bakery' );
	expect( input ).toHaveFocus();
	connector.setUserPreferences.mockRejectedValueOnce(
		Object.assign( new Error( 'ENOSPC: no space left on device' ), { code: 'ENOSPC' } )
	);
	fireEvent.change( input, { target: { value: 'Bakery draft' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	const alert = await screen.findByRole( 'alert' );
	expect( alert ).toHaveTextContent( 'Disk is full. Free up space and try again.' );
	expect( input ).toHaveValue( 'Bakery draft' );
	expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
	expect( input ).toHaveAttribute( 'aria-describedby', alert.id );
	expect( screen.getByRole( 'dialog', { name: 'Rename site' } ) ).toBeVisible();
	expect( getVisibleToasts() ).toHaveLength( 0 );
	fireEvent.change( input, { target: { value: 'Bakery draft 2' } } );
	expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	expect( input ).not.toHaveAttribute( 'aria-invalid' );
} );

it( 'toasts a live site rename failure after the dialog is dismissed', async () => {
	const { connector, user, input } = await openRename();
	const gate = deferred< void >();
	connector.setUserPreferences.mockImplementationOnce( () => gate.promise );
	fireEvent.change( input, { target: { value: 'Bakery draft' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( connector.setUserPreferences ).toHaveBeenCalled() );
	await user.keyboard( '{Escape}' );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: 'Rename site' } ) ).not.toBeInTheDocument()
	);
	await act( async () =>
		gate.reject(
			Object.assign( new Error( 'ENOSPC: no space left on device' ), { code: 'ENOSPC' } )
		)
	);
	await waitFor( () =>
		expect( getVisibleToasts() ).toMatchObject( [
			{
				title: 'Couldn’t rename the site',
				description: 'Disk is full. Free up space and try again.',
			},
		] )
	);
} );

it( 'shows a short fallback when a live site rename fails for an unknown reason', async () => {
	const { connector, user, input } = await openRename();
	connector.setUserPreferences.mockRejectedValueOnce( new Error( 'Rename failed' ) );
	fireEvent.change( input, { target: { value: 'Bakery draft' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'Couldn’t rename the site. Try again.'
	);
	expect( screen.queryByText( 'Rename failed' ) ).not.toBeInTheDocument();
} );
