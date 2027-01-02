import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resolveSettingsLink } from '@/data/settings-sections';
import { SettingsLinkContext } from '@/features/settings/settings-dialog/context';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp, renderWithProviders } from '@/test/render';
import { SettingsRow } from './rows';

async function renderLabel() {
	const view = renderWithProviders(
		<SettingsLinkContext.Provider value>
			<SettingsRow title="Language">
				<input aria-label="Language" />
			</SettingsRow>
		</SettingsLinkContext.Provider>
	);
	return {
		...view,
		button: await screen.findByRole( 'button', { name: 'Copy link to Language' } ),
	};
}

describe( 'setting link labels', () => {
	it( 'copies the stable link and keeps the label accessible', async () => {
		const { button, connector } = await renderLabel();
		fireEvent.click( button );
		await waitFor( () => expect( screen.getByRole( 'status' ) ).toHaveTextContent( 'Copied' ) );
		expect( button ).toHaveAccessibleName( 'Copy link to Language' );
		fireEvent.click( button );
		expect( connector.copyText ).toHaveBeenCalledTimes( 2 );
		expect( connector.copyText ).toHaveBeenCalledWith( 'wp-studio://app/v1/settings?id=language' );
		expect( screen.getByRole( 'textbox', { name: 'Language' } ) ).toBeInTheDocument();
	} );

	it( 'dismisses the copy tooltip with Escape while the checkmark is still visible', async () => {
		const { button } = await renderLabel();
		const user = userEvent.setup();
		await user.hover( button );
		await screen.findByText( 'Copy link to Language' );
		await user.click( button );
		await screen.findByText( 'Copied', { selector: '[data-slot="tooltip-content"][data-open]' } );
		await user.keyboard( '{Escape}' );
		expect( button ).not.toHaveAttribute( 'data-popup-open' );
		expect( button ).toHaveAttribute( 'data-copied' );
	} );

	it( 'leaves site labels and dynamic labels without link buttons', async () => {
		renderWithProviders(
			<>
				<SettingsRow title="Language" />
				<SettingsLinkContext.Provider value>
					<SettingsRow title="My private site" />
				</SettingsLinkContext.Provider>
			</>
		);
		await screen.findByText( 'My private site' );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	it( 'resolves stable IDs to their owning section and falls back for unknown IDs', () => {
		expect( resolveSettingsLink( 'language' ) ).toBe( 'general' );
		expect( resolveSettingsLink( 'theme' ) ).toBe( 'appearance' );
		expect( resolveSettingsLink( 'future-setting' ) ).toBe( 'general' );
	} );

	it( 'saves the bot step preference from General settings', async () => {
		const { connector, user } = renderApp( {
			connector: createFakeConnector( {
				sites: [ makeSite( { id: 'one' } ) ],
				preferences: { multiplayer: true },
			} ),
			path: '/sites/one',
		} );
		await screen.findByRole( 'group', { name: 'Sites' } );
		act( () => connector.emit( 'onOpenSettings', { settingId: 'bot-steps' } ) );
		const picker = await screen.findByRole( 'combobox', { name: 'Show bot steps' } );
		expect( picker ).toHaveTextContent( 'Summary' );
		await user.click( picker );
		await user.click( await screen.findByRole( 'option', { name: 'Never' } ) );
		await waitFor( () => expect( connector.state.preferences.botStepMode ).toBe( 'never' ) );
	} );

	it( 'hides the bot step preference outside multiplayer mode', async () => {
		const { connector } = renderApp( {
			connector: createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } ),
			path: '/sites/one',
		} );
		await screen.findByRole( 'group', { name: 'Sites' } );
		act( () => connector.emit( 'onOpenSettings', { settingId: 'confirm-chat-archive' } ) );
		await screen.findByRole( 'dialog' );
		expect( await screen.findByRole( 'group', { name: 'Chat' } ) ).toBeVisible();
		expect( screen.queryByRole( 'combobox', { name: 'Show bot steps' } ) ).not.toBeInTheDocument();
	} );

	it( 'uses stable IDs for revealing controls', async () => {
		const { connector } = renderApp( {
			connector: createFakeConnector( { sites: [ makeSite( { id: 'one' } ) ] } ),
			path: '/sites/one',
		} );
		await screen.findByRole( 'group', { name: 'Sites' } );
		act( () => connector.emit( 'onOpenSettings', { settingId: 'language' } ) );
		const field = await waitFor( () => {
			const row = document.querySelector( '[data-setting-id="language"]' );
			expect( row ).toHaveAttribute( 'data-settings-match' );
			return row!;
		} );
		const control = screen.getByRole( 'combobox', { name: 'Language' } );
		await waitFor( () => expect( field ).not.toHaveAttribute( 'data-settings-match' ), {
			timeout: 4000,
		} );
		expect( control ).toHaveFocus();
	} );
} );
