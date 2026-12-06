import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { aiSettings, createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { ProviderId } from '@studio/providers';

describe( 'provider sign-in dialogs', () => {
	it.each( [
		{
			provider: 'xai',
			name: 'xAI',
			service: 'Grok',
			method: 'Sign in with Grok',
			code: 'ABCD-EFGH',
		},
		{ provider: 'github-copilot', name: 'GitHub Copilot', service: 'GitHub', code: 'GHJK-LMNP' },
		{ provider: 'openai', name: 'OpenAI', service: 'ChatGPT', method: 'Use ChatGPT' },
	] )(
		'connects $name with Settings hidden, then restores focus',
		async ( { provider, name, service, method, code } ) => {
			const id = provider as ProviderId;
			const connector = createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } );
			connector.startProviderConnect.mockResolvedValue( {
				url: 'https://example.test/approve',
				...( code ? { code } : {} ),
				handoff: { attemptId: 'attempt-1' },
			} );
			let approve!: () => void;
			connector.connectProvider.mockImplementation(
				() =>
					new Promise( ( resolve ) => {
						approve = () => {
							const settings = aiSettings( 'wpcom', [ 'wpcom', id ] );
							connector.getAiSettings.mockResolvedValue( settings );
							resolve( settings );
						};
					} )
			);
			renderApp( { connector, path: '/sites/one?settings=providers' } );
			const row = await screen.findByRole( 'group', { name } );
			const button = within( row ).getByRole( 'button', { name: 'Connect' } );
			await waitFor( () => expect( button ).toBeEnabled() );
			fireEvent.click( button );
			if ( method )
				fireEvent.click(
					await screen.findByRole( 'button', {
						name: method,
					} )
				);
			const dialog = await screen.findByRole( 'dialog', { name: `Connect to ${ service }` } );
			const continueButton = await within( dialog ).findByRole( 'button', {
				name: `Continue to ${ service }`,
			} );
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument();
			expect( connector.openExternalUrl ).not.toHaveBeenCalled();
			expect( connector.connectProvider ).not.toHaveBeenCalled();
			if ( code ) {
				expect( within( dialog ).getByText( code ) ).toBeVisible();
				fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Copy code' } ) );
				await waitFor( () => expect( connector.copyText ).toHaveBeenCalledWith( code ) );
			} else
				expect(
					within( dialog ).queryByRole( 'button', { name: 'Copy code' } )
				).not.toBeInTheDocument();
			fireEvent.click( continueButton );
			await within( dialog ).findByText( 'Waiting for approval…' );
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://example.test/approve' );
			await waitFor( () => expect( connector.connectProvider ).toHaveBeenCalledOnce() );
			await act( async () => approve() );
			expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
			const returned = await within(
				await screen.findByRole( 'group', { name: 'Connected' } )
			).findByRole( 'group', { name } );

			await waitFor( () =>
				expect(
					within( returned ).getByRole( 'button', {
						name: name + ' actions',
					} )
				).toHaveFocus()
			);
		}
	);

	it( 'focuses the credential field when a keyboard user chooses a form', async () => {
		const connector = createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } );
		const { user } = renderApp( { connector, path: '/sites/one?settings=providers' } );
		const row = await screen.findByRole( 'group', { name: 'Anthropic' } );
		const connect = within( row ).getByRole( 'button', { name: 'Connect' } );
		await waitFor( () => expect( connect ).toBeEnabled() );
		await user.click( connect );
		const apiKey = await screen.findByRole( 'button', { name: 'Use an API key' } );
		apiKey.focus();
		await user.keyboard( '{Enter}' );
		expect( await screen.findByLabelText( 'Anthropic API key' ) ).toHaveFocus();
	} );

	it( 'cancels a pending attempt and restores the provider row', async () => {
		const connector = createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } );
		connector.startProviderConnect.mockResolvedValue( {
			url: 'https://example.test/approve',
			code: 'ABCD-EFGH',
			handoff: { attemptId: 'attempt-1' },
		} );
		connector.connectProvider.mockReturnValue( new Promise( () => {} ) );
		renderApp( { connector, path: '/sites/one?settings=providers' } );
		const row = await screen.findByRole( 'group', { name: 'GitHub Copilot' } );
		const button = within( row ).getByRole( 'button', { name: 'Connect' } );
		await waitFor( () => expect( button ).toBeEnabled() );
		fireEvent.click( button );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Continue to GitHub' } ) );
		await screen.findByText( 'Waiting for approval…' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
		await waitFor( () =>
			expect( connector.cancelProviderConnect ).toHaveBeenCalledWith(
				'github-copilot',
				'attempt-1'
			)
		);
		expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
		await waitFor( () =>
			expect(
				within( screen.getByRole( 'group', { name: 'GitHub Copilot' } ) ).getByRole( 'button', {
					name: 'Connect',
				} )
			).toHaveFocus()
		);
	} );
	it( 'retries a rejected sign-in inside the dialog', async () => {
		const connector = createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } );
		connector.startProviderConnect.mockImplementation( async () => ( {
			url: 'https://example.test/approve',
			code: 'ABCD-EFGH',
			handoff: { attemptId: crypto.randomUUID() },
		} ) );
		connector.connectProvider
			.mockRejectedValueOnce( new Error( 'Approval expired. Try again.' ) )
			.mockReturnValueOnce( new Promise( () => {} ) );
		renderApp( { connector, path: '/sites/one?settings=providers' } );
		const row = await screen.findByRole( 'group', { name: 'GitHub Copilot' } );
		const button = within( row ).getByRole( 'button', { name: 'Connect' } );
		await waitFor( () => expect( button ).toBeEnabled() );
		fireEvent.click( button );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Continue to GitHub' } ) );
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'Approval expired.' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		await screen.findByRole( 'button', { name: 'Continue to GitHub' } );
		expect( connector.startProviderConnect ).toHaveBeenCalledTimes( 2 );
		expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
	} );
} );
