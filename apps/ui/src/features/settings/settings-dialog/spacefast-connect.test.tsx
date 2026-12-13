import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { aiSettings, createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const signIn = {
	url: 'https://auth.example.test/spacefast',
	handoff: { attemptId: 'attempt-1' },
};

async function setup() {
	const connector = createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } );
	connector.startProviderConnect.mockResolvedValue( signIn );
	renderApp( { connector, path: '/sites/one?settings=providers' } );
	fireEvent.click( await screen.findByRole( 'tab', { name: 'Hosting' } ) );
	const row = await screen.findByRole( 'group', { name: 'Spacefast' } );
	const button = within( row ).getByRole( 'button', { name: 'Connect' } );
	await waitFor( () => expect( button ).toBeEnabled() );
	return { connector, row, button };
}

const findDialog = () => screen.findByRole( 'dialog', { name: 'Connect to Spacefast' } );

describe( 'Spacefast connection in Providers', () => {
	it( 'offers browser sign-in and returns to Providers on close and approval', async () => {
		const { connector, row, button } = await setup();
		const settings = screen.getByRole( 'dialog', { name: 'Settings' } );
		let deliverSignIn!: ( value: typeof signIn ) => void;
		connector.startProviderConnect.mockReturnValue(
			new Promise( ( resolve ) => {
				deliverSignIn = resolve;
			} )
		);
		let approve!: () => void;
		connector.connectProvider.mockReturnValue(
			new Promise( ( resolve ) => {
				approve = () => {
					const settings = aiSettings( 'wpcom', [ 'wpcom', 'spacefast' ] );
					connector.getAiSettings.mockResolvedValue( settings );
					resolve( settings );
				};
			} )
		);

		fireEvent.click( button );
		const dialog = await findDialog();
		expect( await within( dialog ).findByRole( 'status' ) ).toHaveTextContent(
			'Preparing sign-in…'
		);
		expect(
			within( dialog ).getByRole( 'button', { name: 'Continue on Spacefast' } )
		).toBeDisabled();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Copy code' } )
		).not.toBeInTheDocument();
		await act( async () => deliverSignIn( signIn ) );
		expect(
			await within( dialog ).findByText( 'Approve the connection in your browser.' )
		).toBeVisible();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Copy code' } )
		).not.toBeInTheDocument();
		expect( settings ).toBeInTheDocument();
		expect( settings ).not.toHaveAttribute( 'hidden' );
		expect( row ).toHaveTextContent( 'Publish a static copy of your WordPress site.' );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Continue on Spacefast' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( signIn.url );
		expect( await within( dialog ).findByText( 'Waiting for approval…' ) ).toBeVisible();
		expect( connector.connectProvider ).toHaveBeenCalledWith(
			'spacefast',
			'sign-in',
			signIn.handoff
		);

		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Close' } ) );
		expect( await screen.findByRole( 'tab', { name: 'Hosting', selected: true } ) ).toBeVisible();
		expect( screen.getByRole( 'dialog', { name: 'Settings' } ) ).toBe( settings );
		const returnedRow = await screen.findByRole( 'group', { name: 'Spacefast' } );
		const returnedButton = within( returnedRow ).getByRole( 'button', { name: 'Connect' } );
		await waitFor( () => expect( returnedButton ).toHaveFocus() );
		expect(
			screen.queryByRole( 'dialog', { name: 'Connect to Spacefast' } )
		).not.toBeInTheDocument();

		fireEvent.click( returnedButton );
		const reopenedDialog = await findDialog();
		expect( await within( reopenedDialog ).findByText( 'Waiting for approval…' ) ).toBeVisible();
		expect( connector.startProviderConnect ).toHaveBeenCalledTimes( 1 );
		await act( async () => approve() );
		const connectedRow = await within(
			await screen.findByRole( 'group', { name: 'Connected' } )
		).findByRole( 'group', { name: 'Spacefast' } );

		await waitFor( () =>
			expect( within( connectedRow ).getByRole( 'button', { name: 'Disconnect' } ) ).toHaveFocus()
		);
		expect(
			screen.queryByRole( 'dialog', { name: 'Connect to Spacefast' } )
		).not.toBeInTheDocument();
	} );

	it( 'still offers to copy a code when an older host supplies one', async () => {
		const { connector, button } = await setup();
		connector.startProviderConnect.mockResolvedValue( { ...signIn, code: 'ABCD-EFGH' } );
		connector.connectProvider.mockReturnValue( new Promise( () => {} ) );
		fireEvent.click( button );
		const dialog = await findDialog();
		fireEvent.click( await within( dialog ).findByRole( 'button', { name: 'Copy code' } ) );
		expect( await within( dialog ).findByText( 'Copied' ) ).toBeVisible();
		expect( connector.copyText ).toHaveBeenCalledWith( 'ABCD-EFGH' );
	} );

	it( 'lets the user retry a failed sign-in from the dialog', async () => {
		const { connector, button } = await setup();
		connector.connectProvider
			.mockRejectedValueOnce( new Error( 'The Spacefast sign-in expired. Try again.' ) )
			.mockReturnValueOnce( new Promise( () => {} ) );
		fireEvent.click( button );
		const dialog = await findDialog();
		expect( await within( dialog ).findByRole( 'alert' ) ).toHaveTextContent( 'sign-in expired' );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Try again' } ) );
		expect(
			await within( dialog ).findByRole( 'button', { name: 'Continue on Spacefast' } )
		).toBeEnabled();
		expect( connector.startProviderConnect ).toHaveBeenCalledTimes( 2 );
	} );
} );
