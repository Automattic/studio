import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SelectedSiteFolder } from '@/data/core';

const staticFolder: SelectedSiteFolder = {
	name: 'bakery-html',
	path: '/projects/bakery-html',
	isEmpty: false,
	isWordPress: false,
	isStaticSite: true,
};

async function openImport( overrides?: Parameters< typeof createFakeConnector >[ 1 ] ) {
	const connector = createFakeConnector( undefined, overrides );
	renderApp( { connector, path: '/?addSite=import' } );
	const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
	return { connector, dialog };
}

async function submit( dialog: HTMLElement ) {
	const button = within( dialog ).getByRole( 'button', { name: 'Add site' } );
	await waitFor( () => expect( button ).toBeEnabled() );
	fireEvent.click( button );
}

describe( 'Add site › Import › Static site', () => {
	it( 'offers a folder of static HTML as a static site import', async () => {
		const { connector, dialog } = await openImport();
		connector.selectSiteFolder.mockResolvedValueOnce( staticFolder );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Choose file or folder' } ) );

		await screen.findByText( 'Static site' );
		await waitFor( () =>
			expect( within( dialog ).getByLabelText( 'Site name' ) ).toHaveValue( 'bakery-html' )
		);
		expect( within( dialog ).getByLabelText( 'Site folder' ) ).not.toHaveValue( staticFolder.path );

		await submit( dialog );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		const params = connector.createSite.mock.calls[ 0 ][ 0 ];
		expect( params ).toMatchObject( {
			name: 'bakery-html',
			staticImportSource: '/projects/bakery-html',
		} );
		expect( params.blueprint ).toBeUndefined();
		expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
	} );

	it( 'refuses a folder with neither WordPress nor HTML', async () => {
		const { connector, dialog } = await openImport();
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name: 'notes',
			path: '/projects/notes',
			isEmpty: false,
			isWordPress: false,
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Choose file or folder' } ) );

		await screen.findByText(
			'Choose a folder containing an existing WordPress site or a static HTML site.'
		);
		expect( screen.queryByText( 'Static site' ) ).not.toBeInTheDocument();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'validates the website URL before selecting it', async () => {
		const { connector, dialog } = await openImport();
		const input = within( dialog ).getByLabelText( 'Import from a website URL' );
		const importButton = within( dialog ).getByRole( 'button', { name: 'Import' } );
		expect( importButton ).toBeEnabled();

		for ( const value of [ '', 'example.com', 'ftp://example.com', 'https://' ] ) {
			fireEvent.change( input, { target: { value } } );
			fireEvent.click( importButton );
			expect(
				await within( dialog ).findByText(
					'Enter a website URL that starts with http:// or https://.'
				)
			).toBeVisible();
			expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
			expect( input ).toHaveFocus();
		}
		expect( within( dialog ).queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'imports a website URL through createSite', async () => {
		const { connector, dialog } = await openImport();
		fireEvent.change( within( dialog ).getByLabelText( 'Import from a website URL' ), {
			target: { value: ' https://www.bakery.example/menu ' },
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Import' } ) );

		await screen.findByText( 'https://www.bakery.example/menu' );
		await waitFor( () =>
			expect( within( dialog ).getByLabelText( 'Site name' ) ).toHaveValue( 'bakery.example' )
		);
		await submit( dialog );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			name: 'bakery.example',
			staticImportSource: 'https://www.bakery.example/menu',
		} );
	} );

	it( 'reports a failed import once and refreshes the sites it may have kept', async () => {
		const { connector, dialog } = await openImport();
		connector.createSite.mockRejectedValueOnce( new Error( 'No HTML files found in source' ) );
		connector.selectSiteFolder.mockResolvedValueOnce( staticFolder );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Choose file or folder' } ) );
		await screen.findByText( 'Static site' );
		const listCalls = connector.getSites.mock.calls.length;
		await submit( dialog );

		expect( await screen.findByText( 'Couldn’t create site: bakery-html' ) ).toBeVisible();
		expect( screen.getAllByText( /Couldn’t create site|could not import/ ) ).toHaveLength( 1 );
		await waitFor( () =>
			expect( connector.getSites.mock.calls.length ).toBeGreaterThan( listCalls )
		);
		expect( connector.deleteSite ).not.toHaveBeenCalled();
	} );

	it( 'hides static site import when the host does not support it', async () => {
		const { connector, dialog } = await openImport( {
			capabilities: { staticSiteImport: false },
		} );
		expect(
			within( dialog ).queryByLabelText( 'Import from a website URL' )
		).not.toBeInTheDocument();
		connector.selectSiteFolder.mockResolvedValueOnce( staticFolder );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Choose file or folder' } ) );
		await screen.findByText( 'Choose a folder containing an existing WordPress site.' );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );
} );
