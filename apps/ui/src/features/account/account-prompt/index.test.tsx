import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { AccountPromptDialog } from './index';

function Prompt() {
	const [ open, setOpen ] = useState( true );
	return (
		<>
			<button onClick={ () => setOpen( true ) }>Share</button>
			<AccountPromptDialog
				open={ open }
				onOpenChange={ setOpen }
				title="Do more with WordPress"
				description="Log in to share your site."
				source="unknown"
			/>
		</>
	);
}

describe( 'AccountPromptDialog', () => {
	it( 'offers the WordPress.com account action alongside a different provider', async () => {
		const connector = createFakeConnector( { user: null } );
		const chooseProvider = vi.fn();
		renderWithProviders(
			<AccountPromptDialog
				open
				onOpenChange={ () => {} }
				title="Put your feedback to work"
				description="Connect an AI provider to turn your notes and ideas into changes to your site."
				source="assistant_tab"
				onSkip={ chooseProvider }
				secondaryLabel="Choose a different provider"
			/>,
			{ connector }
		);
		fireEvent.click( await screen.findByRole( 'button', { name: 'Choose a different provider' } ) );
		expect( chooseProvider ).toHaveBeenCalledOnce();
		expect( connector.authenticate ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				false,
				'assistant_tab',
				expect.objectContaining( { account_choice: 'browser' } )
			)
		);
	} );

	it( 'allows retrying login after closing and reopening the prompt', async () => {
		const connector = createFakeConnector( { user: null } );
		connector.authenticate.mockReturnValue( new Promise( () => {} ) );
		renderWithProviders( <Prompt />, { connector } );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Log in or create account' } ) );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 1 ) );
		expect( screen.getByText( 'Log in to share your site.' ) ).toBeVisible();

		fireEvent.keyDown( screen.getByRole( 'dialog' ), { key: 'Escape' } );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		fireEvent.click( screen.getByRole( 'button', { name: 'Share' } ) );

		const logIn = await screen.findByRole( 'button', { name: 'Log in or create account' } );
		expect( logIn ).toBeEnabled();
		fireEvent.click( logIn );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 2 ) );
	} );

	it( 'allows retrying while the first browser login is still pending', async () => {
		const connector = createFakeConnector( { user: null } );
		connector.authenticate.mockReturnValue( new Promise( () => {} ) );
		const { user } = renderWithProviders( <Prompt />, { connector } );
		const logIn = await screen.findByRole( 'button', { name: 'Log in or create account' } );
		await user.click( logIn );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 1 ) );

		expect( logIn ).toBeEnabled();
		await user.click( logIn );
		await waitFor( () => expect( connector.authenticate ).toHaveBeenCalledTimes( 2 ) );
	} );
} );
