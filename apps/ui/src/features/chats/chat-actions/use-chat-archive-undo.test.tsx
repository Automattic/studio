import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { promptEntry } from '@/test/session-entries';

it.each( [ 'type', 'manual' ] as const )(
	'restores an archived pinned chat to its pinned place with %s sorting',
	async ( sidebarPinnedSort ) => {
		const site = makeSite( { id: 's', name: 'Site' } );
		const sessions = [ 'a', 'b', 'c' ].map( ( id ) => ( {
			summary: makeSession( { id, ownerSiteId: 's', firstPrompt: `Chat ${ id }` } ),
			entries: [],
		} ) );
		const pins = [ 'chat:a', 'site:s', 'chat:b' ];
		const connector = createFakeConnector( {
			sites: [ site ],
			sessions,
			preferences: { sidebarPins: pins, sidebarPinnedSort },
		} );
		const { history } = renderApp( { connector, path: '/sessions/c' } );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/c' ) );
		const pinned = await screen.findByRole( 'group', { name: 'Pinned' } );
		const chatRow = ( await within( pinned ).findByRole( 'button', { name: 'Chat a' } ) ).closest(
			'li'
		)!;
		fireEvent.click( within( chatRow ).getByRole( 'button', { name: 'Archive chat' } ) );
		const confirmation = await screen.findByRole( 'dialog', { name: 'Archive chat?' } );
		fireEvent.click( within( confirmation ).getByRole( 'button', { name: 'Archive' } ) );
		await waitFor( () =>
			expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'a', { archived: true } )
		);
		await waitFor( () =>
			expect( within( pinned ).queryByText( 'Chat a' ) ).not.toBeInTheDocument()
		);
		fireEvent.click( await screen.findByRole( 'button', { name: 'Undo' } ) );
		await waitFor( () =>
			expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'a', { archived: false } )
		);
		expect( connector.state.preferences.sidebarPins ).toEqual( pins );
		expect( await within( pinned ).findByText( 'Chat a' ) ).toBeVisible();
	}
);

it( 'remembers the opt-out only after confirmation and lets the user turn it back on', async () => {
	const site = makeSite( { id: 's', name: 'Site' } );
	const connector = createFakeConnector( {
		sites: [ site ],
		sessions: [ 'a', 'b' ].map( ( id ) => ( {
			summary: makeSession( { id, ownerSiteId: 's', firstPrompt: `Chat ${ id }` } ),
			entries: [],
		} ) ),
	} );
	const { history, user } = renderApp( { connector, path: '/sessions/a' } );
	const recent = await screen.findByRole( 'group', { name: 'Recent' } );
	const archiveButton = ( id: string ) =>
		within(
			within( recent )
				.getByRole( 'button', { name: `Chat ${ id }` } )
				.closest( 'li' )!
		).getByRole( 'button', { name: 'Archive chat' } );
	const confirmation = () => screen.findByRole( 'dialog', { name: 'Archive chat?' } );

	await user.click( archiveButton( 'a' ) );
	let dialog = await confirmation();
	expect( dialog ).toHaveAccessibleDescription( /sidebar.*command palette/ );
	await waitFor( () =>
		expect( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) ).toHaveFocus()
	);
	await user.click( within( dialog ).getByRole( 'checkbox', { name: 'Don’t ask again' } ) );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
	expect( archiveButton( 'a' ) ).toHaveFocus();
	expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	expect( connector.updateSessionMetadata ).not.toHaveBeenCalledWith( 'a', { archived: true } );

	fireEvent.keyDown( archiveButton( 'a' ), { key: 'A', ctrlKey: true, shiftKey: true } );
	dialog = await confirmation();
	const checkbox = within( dialog ).getByRole( 'checkbox', { name: 'Don’t ask again' } );
	expect( checkbox ).not.toBeChecked();
	await user.click( checkbox );
	await user.click( within( dialog ).getByRole( 'button', { name: 'Archive' } ) );
	await waitFor( () => expect( connector.state.preferences.confirmChatArchive ).toBe( false ) );
	await screen.findByRole( 'button', { name: 'Undo' } );
	await user.click( archiveButton( 'b' ) );
	await waitFor( () => {
		expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'b', { archived: true } );
		expect( screen.queryByRole( 'dialog', { name: 'Archive chat?' } ) ).not.toBeInTheDocument();
	} );

	await act( () => history.push( '/sites/s/new?settings=general' ) );
	const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
	const toggle = await within( settings ).findByRole( 'switch', {
		name: 'Confirm before archiving chats',
	} );
	expect( toggle ).not.toBeChecked();
	await user.click( toggle );
	await waitFor( () => expect( connector.state.preferences.confirmChatArchive ).toBe( true ) );
} );

it( 'keeps the chat reached via Back when confirming an archive', async () => {
	const connector = createFakeConnector( {
		sites: [ makeSite( { id: 's' } ) ],
		sessions: [ 'a', 'b', 'c' ].map( ( id ) => ( {
			summary: makeSession( { id, ownerSiteId: 's', title: `Chat ${ id }` } ),
			entries: [],
		} ) ),
	} );
	const { history } = renderApp( { connector, path: '/sessions/c' } );
	const recent = await screen.findByRole( 'group', { name: 'Recent' } );
	const chat = await within( recent ).findByRole( 'button', { name: 'Chat a' } );
	fireEvent.click( chat );
	await waitFor( () => expect( chat ).toHaveAttribute( 'aria-current', 'page' ) );
	fireEvent.click(
		within( chat.closest( 'li' )! ).getByRole( 'button', { name: 'Archive chat' } )
	);
	const confirmation = await screen.findByRole( 'dialog', { name: 'Archive chat?' } );

	await act( () => history.back() );
	await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/c' ) );
	fireEvent.click( within( confirmation ).getByRole( 'button', { name: 'Archive' } ) );
	await screen.findByRole( 'button', { name: 'Undo' } );
	expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'a', { archived: true } );
	expect( history.location.pathname ).toBe( '/sessions/c' );
} );

it( 'ignores the archive shortcut in an archived chat', async () => {
	const connector = createFakeConnector( {
		sites: [ makeSite( { id: 's' } ) ],
		sessions: [
			{
				summary: makeSession( { id: 'archived-chat', ownerSiteId: 's', archived: true } ),
				entries: [ promptEntry( 'Previously archived message' ) ],
			},
		],
	} );
	renderApp( { connector, path: '/sessions/archived-chat' } );
	await screen.findByText( 'Previously archived message' );
	fireEvent.keyDown( document.body, { key: 'A', ctrlKey: true, shiftKey: true } );
	expect( screen.queryByRole( 'dialog', { name: 'Archive chat?' } ) ).not.toBeInTheDocument();
	expect( connector.updateSessionMetadata ).not.toHaveBeenCalledWith( 'archived-chat', {
		archived: true,
	} );
} );
