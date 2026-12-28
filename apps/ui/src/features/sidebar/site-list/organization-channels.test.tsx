import { screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { promptEntry } from '@/test/session-entries';

it( 'opens a new channel without a site and lists its thread after reload', async () => {
	const channels: { id: string; name: string }[] = [];
	const state = {
		user: TEST_USER,
		preferences: { multiplayer: true },
	};
	const methods: Parameters< typeof createFakeConnector >[ 1 ] = {
		getOrganizationChannels: async () => channels.slice(),
		changeOrganizationChannel: async ( change ) => {
			if ( change.action !== 'create' ) throw new Error( 'Expected a new channel' );
			const created = { id: '2', name: change.name };
			channels.push( created );
			return { channels: channels.slice(), created };
		},
	};
	const connector = createFakeConnector( state, methods );
	const view = renderApp( { connector, path: '/sites' } );
	await view.user.click( await screen.findByRole( 'button', { name: 'Add channel' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'New channel' } ) );
	await view.user.type( dialog.getByRole( 'textbox', { name: 'Channel name' } ), ' Planning ' );
	await view.user.click( dialog.getByRole( 'button', { name: 'Create channel' } ) );
	await waitFor( () => expect( view.history.location.pathname ).toMatch( /^\/sessions\// ) );
	expect( await screen.findByRole( 'combobox' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Site menu' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'group', { name: 'Planning threads' } ) ).not.toBeInTheDocument();
	const [ draft ] = await connector.getSessions();
	expect( draft ).toMatchObject( { channelId: '2' } );
	view.unmount();

	const thread = {
		summary: makeSession( { ...draft, firstPrompt: 'Plan the launch' } ),
		entries: [ promptEntry( 'Plan the launch' ) ],
	};
	renderApp( {
		connector: createFakeConnector( { ...state, sessions: [ thread ] }, methods ),
		path: `/sessions/${ draft.id }`,
	} );
	const group = await screen.findByRole( 'group', { name: 'Planning threads' } );
	expect( within( group ).getByText( 'Plan the launch' ) ).toBeVisible();
} );
