import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { setComposerText } from '@/test/composer-input';
import { createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { promptEntry } from '@/test/session-entries';

it( 'adds the first channel, reopens its main chat after reload, and lists only sent threads', async () => {
	const channels: { id: string; name: string }[] = [];
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			sites: [ makeSite( { id: 'one' } ) ],
			preferences: { multiplayer: true },
		},
		{
			getOrganizationChannels: async () => channels.slice(),
			changeOrganizationChannel: async ( change ) => {
				if ( change.action !== 'create' ) throw new Error( 'Expected a new channel' );
				const created = { id: '2', name: change.name };
				channels.push( created );
				return { channels: channels.slice(), created };
			},
		}
	);
	// Stand in for the agent saving the transcript and publishing its exit event.
	connector.continueSession.mockImplementation( async ( id, text ) => {
		const session = connector.state.sessions.find( ( item ) => item.summary.id === id )!;
		session.entries.push( promptEntry( text ) );
		session.summary = { ...session.summary, firstPrompt: session.summary.firstPrompt ?? text };
		return { runId: `${ id }-run` };
	} );
	const send = async ( text: string, id: string ) => {
		setComposerText( await screen.findByRole( 'combobox' ), text );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledWith( id, text, expect.anything() )
		);
		await act( async () =>
			connector.emit( 'onAgentEvent', {
				sessionId: id,
				runId: `${ id }-run`,
				event: {
					type: 'run.exited',
					timestamp: new Date().toISOString(),
					status: 'success',
					code: 0,
				},
			} )
		);
	};
	const view = renderApp( { connector, path: '/sites' } );
	await screen.findByRole( 'group', { name: 'Sites' } );
	expect( screen.queryByRole( 'group', { name: 'Channels' } ) ).not.toBeInTheDocument();
	await view.user.click( await screen.findByRole( 'button', { name: /^Organization:/ } ) );
	await view.user.click( await screen.findByRole( 'menuitem', { name: 'New channel' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'New channel' } ) );
	await view.user.type( dialog.getByRole( 'textbox', { name: 'Channel name' } ), ' Planning ' );
	await view.user.click( dialog.getByRole( 'button', { name: 'Create channel' } ) );
	await waitFor( () => expect( view.history.location.pathname ).toMatch( /^\/sessions\// ) );
	const path = view.history.location.pathname;
	const [ main ] = await connector.getSessions();
	expect( main ).toMatchObject( { channelId: '2', isChannelMain: true } );
	const group = await screen.findByRole( 'group', { name: 'Channels' } );
	expect( within( group ).getByRole( 'button', { name: 'Add channel' } ) ).toBeVisible();
	expect(
		group.compareDocumentPosition( screen.getByRole( 'group', { name: 'Sites' } ) ) &
			Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect( await screen.findByRole( 'combobox' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Site menu' } ) ).not.toBeInTheDocument();
	await send( 'Plan the launch', main.id );
	await view.user.click( within( group ).getByRole( 'button', { name: 'Planning' } ) );
	expect( view.history.location.pathname ).toBe( path );
	expect( await screen.findByText( 'Plan the launch' ) ).toBeVisible();
	expect( screen.queryByRole( 'group', { name: 'Planning threads' } ) ).not.toBeInTheDocument();
	view.unmount();

	const reloaded = renderApp( { connector, path: '/sites' } );
	const channel = await screen.findByRole( 'button', { name: 'Planning' } );
	await reloaded.user.click( channel );
	await waitFor( () => expect( reloaded.history.location.pathname ).toBe( path ) );
	expect( await screen.findByText( 'Plan the launch' ) ).toBeVisible();
	expect( await connector.getSessions() ).toHaveLength( 1 );
	await reloaded.user.click(
		screen.getByRole( 'button', { name: 'Channel actions for Planning' } )
	);
	await reloaded.user.click( await screen.findByRole( 'menuitem', { name: 'New thread' } ) );
	await waitFor( () => expect( reloaded.history.location.pathname ).not.toBe( path ) );
	const threadPath = reloaded.history.location.pathname;
	const thread = ( await connector.getSessions() ).find( ( session ) => session.id !== main.id )!;
	expect( thread ).toMatchObject( { channelId: '2' } );
	expect( screen.queryByText( 'Plan the launch' ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'group', { name: 'Planning threads' } ) ).not.toBeInTheDocument();
	await send( 'Draft the announcement', thread.id );
	const threads = await screen.findByRole( 'group', { name: 'Planning threads' } );
	expect( within( threads ).getByText( 'Draft the announcement' ) ).toBeVisible();
	expect( within( threads ).queryByText( 'Plan the launch' ) ).not.toBeInTheDocument();
	await reloaded.user.click( screen.getByRole( 'button', { name: 'Planning' } ) );
	await waitFor( () => expect( reloaded.history.location.pathname ).toBe( path ) );
	expect( await screen.findByText( 'Plan the launch' ) ).toBeVisible();
	reloaded.unmount();

	renderApp( { connector, path: threadPath } );
	const reloadedThreads = await screen.findByRole( 'group', { name: 'Planning threads' } );
	expect(
		within( reloadedThreads ).getByRole( 'button', { name: 'Draft the announcement' } )
	).toHaveAttribute( 'aria-current', 'page' );
} );
