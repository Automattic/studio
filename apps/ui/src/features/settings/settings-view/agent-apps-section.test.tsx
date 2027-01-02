import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { AgentAppsSection } from './agent-apps-section';
import type { AgentApp, AgentAppId } from '@/data/core';

async function setup( {
	connected = [],
	missing,
	updates = {},
	multiplayer = false,
	commands = [],
}: {
	connected?: AgentAppId[];
	missing?: AgentAppId;
	multiplayer?: boolean;
	commands?: AgentApp[ 'botApp' ][];
	updates?: Partial< Record< AgentAppId, AgentApp[ 'updateStatus' ] > >;
} = {} ) {
	const connector = createFakeConnector( { preferences: { multiplayer } } );
	const plugins = new Set( connected );
	connector.getAgentApps.mockImplementation( async () => [
		{
			id: 'claude-code',
			botApp: commands.includes( 'claude-code' ) ? 'claude-code' : undefined,
			installed: missing !== 'claude-code',
			connected: plugins.has( 'claude-code' ),
			updateStatus: updates[ 'claude-code' ],
		},
		{
			id: 'codex',
			botApp: commands.includes( 'codex' ) ? 'codex' : undefined,
			installed: missing !== 'codex',
			connected: plugins.has( 'codex' ),
			updateStatus: updates.codex,
		},
		{
			id: 'cursor',
			installed: missing !== 'cursor',
			connected: plugins.has( 'cursor' ),
			updateStatus: updates.cursor,
		},
		{
			id: 'grok-build',
			installed: true,
			connected: plugins.has( 'grok-build' ),
			updateStatus: updates[ 'grok-build' ],
		},
	] );
	connector.connectAgentApp.mockImplementation( async ( id ) => {
		plugins.add( id );
		delete updates[ id ];
	} );
	renderWithProviders( <AgentAppsSection />, { connector } );
	const row = async ( name: string ) => within( await screen.findByRole( 'group', { name } ) );
	return { connector, plugins, row };
}

describe( 'Agent apps setting', () => {
	it.each( [
		[ 'claude-code', 'Claude Code', 'Claude Code' ],
		[ 'codex', 'ChatGPT', 'Codex' ],
	] as const )(
		'adds %s as a bot without changing the plugin action',
		async ( app, label, name ) => {
			const { connector, row } = await setup( { multiplayer: true, commands: [ app ] } );
			connector.saveOrganizationBot.mockResolvedValue( [ { id: app, name, app } ] );
			const settings = await row( label );
			const plugin = settings.getByRole( 'button', {
				name: app === 'codex' ? 'View plugin' : 'Add to Claude Code',
			} );
			fireEvent.click( settings.getByRole( 'button', { name: `Add ${ name } as bot` } ) );
			expect( await settings.findByText( 'Bot' ) ).toBeVisible();
			expect( connector.saveOrganizationBot ).toHaveBeenCalledWith( { app } );
			expect( plugin ).toBeEnabled();
			expect( screen.queryByRole( 'button', { name: /Add .* as bot/ } ) ).not.toBeInTheDocument();
		}
	);

	it.each( [ false, true ] )(
		'hides bot actions when multiplayer or the command is missing',
		async ( multiplayer ) => {
			const { row } = await setup( {
				multiplayer,
				commands: multiplayer ? [] : [ 'claude-code', 'codex' ],
			} );
			for ( const name of [ 'Claude Code', 'ChatGPT' ] ) {
				expect(
					( await row( name ) ).queryByRole( 'button', { name: /Add .* as bot/ } )
				).not.toBeInTheDocument();
			}
		}
	);
	it( 'installs the plugin in an app and shows it connected', async () => {
		const { connector, row } = await setup();
		const grok = await row( 'Grok Build' );
		const description = grok.getByText( 'A coding agent that runs in your terminal.' );
		fireEvent.click( grok.getByRole( 'button', { name: 'Add to Grok Build' } ) );
		await waitFor( () => expect( connector.connectAgentApp ).toHaveBeenCalledWith( 'grok-build' ) );
		expect( await grok.findByText( 'Installed' ) ).toBeVisible();
		expect( grok.queryByRole( 'button', { name: 'Installed' } ) ).not.toBeInTheDocument();
		expect( description ).toBeVisible();
	} );

	it( 'disables the button while it connects', async () => {
		const { connector, plugins, row } = await setup();
		let finish!: () => void;
		connector.connectAgentApp.mockImplementationOnce(
			( id ) =>
				new Promise< void >( ( resolve ) => {
					finish = () => {
						plugins.add( id );
						resolve();
					};
				} )
		);
		const claude = await row( 'Claude Code' );
		fireEvent.click( claude.getByRole( 'button', { name: 'Add to Claude Code' } ) );
		expect( await claude.findByRole( 'button', { name: 'Installing' } ) ).toBeDisabled();
		finish();
		expect( await claude.findByText( 'Installed' ) ).toBeVisible();
	} );

	it( 'shows an app that already has the plugin as connected', async () => {
		const { row } = await setup( { connected: [ 'claude-code', 'cursor' ] } );
		for ( const name of [ 'Claude Code', 'Cursor' ] ) {
			const app = await row( name );
			expect( app.getByText( 'Installed' ) ).toBeVisible();
			expect( app.queryByRole( 'button', { name: 'Installed' } ) ).not.toBeInTheDocument();
			expect( app.queryByRole( 'button', { name: 'Update' } ) ).not.toBeInTheDocument();
		}
	} );

	it( 'shows the app’s error and retries a failed installation', async () => {
		const { connector, plugins, row } = await setup();
		connector.connectAgentApp.mockRejectedValueOnce(
			new Error( 'Claude Code couldn’t install the WordPress Studio plugin: network down' )
		);
		const claude = await row( 'Claude Code' );
		fireEvent.click( claude.getByRole( 'button', { name: 'Add to Claude Code' } ) );
		expect(
			await claude.findByText(
				'Claude Code couldn’t install the WordPress Studio plugin: network down'
			)
		).toBeVisible();
		expect( claude.getByRole( 'alert' ) ).toHaveTextContent( 'network down' );
		expect( claude.getByText( 'Anthropic’s AI coding agent.' ) ).toBeVisible();
		let finishRetry!: () => void;
		connector.connectAgentApp.mockImplementationOnce(
			( id ) =>
				new Promise< void >( ( resolve ) => {
					finishRetry = () => {
						plugins.add( id );
						resolve();
					};
				} )
		);
		fireEvent.click( claude.getByRole( 'button', { name: 'Retry' } ) );
		expect( await claude.findByRole( 'button', { name: 'Retrying' } ) ).toBeDisabled();
		finishRetry();
		expect( await claude.findByText( 'Installed' ) ).toBeVisible();
		expect( claude.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	describe.each( [
		{
			id: 'codex',
			name: 'ChatGPT',
			description: 'Install the WordPress Studio plugin in ChatGPT.',
			url: 'https://chatgpt.com/plugins/plugins_6ad3ad9e33f48191b7ee5f08bf3b6e7e?open_in_app',
		},
		{
			id: 'cursor',
			name: 'Cursor',
			description: 'Install or manage the WordPress Studio plugin in Cursor.',
			url: 'https://cursor.com/marketplace/wordpress/wp-studio',
		},
	] as const )( '$name', ( { id, name, description, url } ) => {
		it( 'opens the listing and waits for the plugin to be detected on return', async () => {
			const { connector, plugins, row } = await setup();
			const app = await row( name );
			expect( app.getByText( description ) ).toBeVisible();
			fireEvent.click( app.getByRole( 'button', { name: 'View plugin' } ) );
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( url );
			expect( connector.connectAgentApp ).not.toHaveBeenCalled();
			expect( app.queryByText( 'Installed' ) ).not.toBeInTheDocument();

			plugins.add( id );
			fireEvent.focus( window );
			expect( await app.findByText( 'Installed' ) ).toBeVisible();
			expect( app.queryByRole( 'button', { name: 'View plugin' } ) ).not.toBeInTheDocument();
		} );

		it( 'keeps the listing accessible when the app cannot be found', async () => {
			const { row } = await setup( { missing: id } );
			expect( ( await row( name ) ).getByRole( 'button', { name: 'View plugin' } ) ).toBeEnabled();
		} );

		it( 'can still update a legacy installation', async () => {
			const { connector, row } = await setup( {
				connected: [ id ],
				updates: { [ id ]: 'available' },
			} );
			const app = await row( name );
			fireEvent.click( app.getByRole( 'button', { name: 'Update' } ) );
			await waitFor( () => expect( connector.connectAgentApp ).toHaveBeenCalledWith( id ) );
			expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		} );
	} );

	it( 'disables an app that isn’t installed', async () => {
		const { connector, row } = await setup( { missing: 'claude-code' } );
		const claude = await row( 'Claude Code' );
		const button = claude.getByRole( 'button', { name: 'Not installed' } );
		expect( button ).toBeDisabled();
		fireEvent.click( button );
		expect( connector.connectAgentApp ).not.toHaveBeenCalled();
	} );

	it( 'keeps the Installed badge while an available update runs', async () => {
		const { connector, row } = await setup( {
			connected: [ 'claude-code' ],
			updates: { 'claude-code': 'available' },
		} );
		let finish!: () => void;
		connector.connectAgentApp.mockImplementationOnce(
			() =>
				new Promise< void >( ( resolve ) => {
					finish = resolve;
				} )
		);
		const claude = await row( 'Claude Code' );
		expect( claude.getByText( 'Installed' ) ).toBeVisible();
		fireEvent.click( claude.getByRole( 'button', { name: 'Update' } ) );
		expect( await claude.findByRole( 'button', { name: 'Updating' } ) ).toBeDisabled();
		expect( claude.getByText( 'Installed' ) ).toBeVisible();
		finish();
		await waitFor( () =>
			expect( connector.connectAgentApp ).toHaveBeenCalledWith( 'claude-code' )
		);
	} );

	it( 'offers Retry after a failed update and removes it when the retry succeeds', async () => {
		const { connector, row } = await setup( {
			connected: [ 'claude-code' ],
			updates: { 'claude-code': 'available' },
		} );
		connector.connectAgentApp.mockRejectedValueOnce( new Error( 'Update failed: network down' ) );
		const claude = await row( 'Claude Code' );
		fireEvent.click( claude.getByRole( 'button', { name: 'Update' } ) );
		expect( await claude.findByRole( 'alert' ) ).toHaveTextContent( 'network down' );
		expect( claude.getByText( 'Installed' ) ).toBeVisible();
		fireEvent.click( claude.getByRole( 'button', { name: 'Retry' } ) );
		await waitFor( () =>
			expect(
				claude.queryByRole( 'button', { name: /^(?:Update|Updating|Retry|Retrying)$/ } )
			).not.toBeInTheDocument()
		);
		expect( claude.getByText( 'Installed' ) ).toBeVisible();
		expect( claude.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'offers Retry when an automatic update needs to reinstall the plugin', async () => {
		const { connector, row } = await setup( { updates: { 'grok-build': 'failed' } } );
		const grok = await row( 'Grok Build' );
		expect( grok.queryByText( 'Installed' ) ).not.toBeInTheDocument();
		fireEvent.click( grok.getByRole( 'button', { name: 'Retry' } ) );
		expect( await grok.findByText( 'Installed' ) ).toBeVisible();
		expect( connector.connectAgentApp ).toHaveBeenCalledWith( 'grok-build' );
	} );

	it( 'disables the action during an automatic update', async () => {
		const { row } = await setup( {
			connected: [ 'cursor' ],
			updates: { cursor: 'updating' },
		} );
		const cursor = await row( 'Cursor' );
		expect( cursor.getByRole( 'button', { name: 'Updating' } ) ).toBeDisabled();
		expect( cursor.getByText( 'Installed' ) ).toBeVisible();
	} );
} );
