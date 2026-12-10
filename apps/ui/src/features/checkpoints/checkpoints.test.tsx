import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import {
	createFakeConnector,
	makeCheckpoint,
	makeSession,
	makeSite,
	TEST_USER,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { Checkpoint, SessionEntry } from '@/data/core';
import type { FakeConnectorInitialState } from '@/test/fake-connector';

const SITE = makeSite( { id: 'site-1', name: 'Bakery' } );
const RESTORE = { name: 'Restore to before this' };

const prompt = ( text: string, data: Record< string, unknown > = {} ) =>
	( {
		type: 'custom',
		id: `prompt-${ text }`,
		parentId: null,
		timestamp: '2026-06-05T12:00:00.000Z',
		customType: 'studio.user_prompt',
		data: { text, source: 'prompt', ...data },
	} ) as SessionEntry;
const steer = ( text: string ) => ( { ...prompt( text ), data: { text, source: 'steer' } } );
const savedFor = ( id: string ) => ( { checkpoint: { siteId: SITE.id, id } } );

function setup(
	initial: FakeConnectorInitialState = {},
	{ path = '/sessions/chat', checkpoints = true } = {}
) {
	const connector = createFakeConnector(
		{
			sites: [ SITE ],
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries: [] } ],
			...initial,
		},
		{ capabilities: { checkpoints } }
	);
	return renderApp( { connector, path } );
}

describe( 'Restore to before this', () => {
	const entries = [
		prompt( 'Add a menu page', savedFor( 'first' ) ),
		prompt( 'Make the header brown', savedFor( 'second' ) ),
		// Answers a question, leaving the site unchanged, so the same checkpoint serves it.
		prompt( 'Dark brown', savedFor( 'second' ) ),
		steer( 'Also the footer' ),
		prompt( 'Use a serif font', savedFor( 'deleted' ) ),
		prompt( 'Sent before checkpoints existed' ),
	];
	const checkpoints = {
		[ SITE.id ]: [ makeCheckpoint( { id: 'second' } ), makeCheckpoint( { id: 'first' } ) ],
	};

	it( 'shows on every message whose checkpoint the site still has, and nowhere else', async () => {
		setup( {
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries } ],
			checkpoints,
		} );

		await waitFor( () => expect( screen.getAllByRole( 'button', RESTORE ) ).toHaveLength( 3 ) );
		const message = ( text: string ) =>
			screen.getByText( text ).closest< HTMLElement >( '[data-message-id]' )!;
		for ( const text of [ 'Add a menu page', 'Make the header brown', 'Dark brown' ] ) {
			expect( within( message( text ) ).getByRole( 'button', RESTORE ) ).toBeVisible();
		}
		for ( const text of [
			'Also the footer',
			'Use a serif font',
			'Sent before checkpoints existed',
		] ) {
			expect( within( message( text ) ).queryByRole( 'button', RESTORE ) ).not.toBeInTheDocument();
		}
	} );

	it( 'still shows in an archived chat', async () => {
		setup( {
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: SITE.id, archived: true } ),
					entries,
				},
			],
			checkpoints,
		} );

		await waitFor( () => expect( screen.getAllByRole( 'button', RESTORE ) ).toHaveLength( 3 ) );
	} );

	it( 'hides while the chat’s agent works, and comes back when it stops', async () => {
		const { connector } = setup( {
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries } ],
			checkpoints,
		} );
		await waitFor( () => expect( screen.getAllByRole( 'button', RESTORE ) ).toHaveLength( 3 ) );
		const run = ( event: Record< string, unknown > ) =>
			act( () =>
				connector.emit( 'onAgentEvent', {
					sessionId: 'chat',
					runId: 'run',
					event: { timestamp: new Date().toISOString(), ...event },
				} as never )
			);

		run( { type: 'run.started' } );
		await waitFor( () =>
			expect( screen.queryByRole( 'button', RESTORE ) ).not.toBeInTheDocument()
		);

		run( { type: 'run.exited', status: 'success', code: 0 } );
		await waitFor( () => expect( screen.getAllByRole( 'button', RESTORE ) ).toHaveLength( 3 ) );
	} );

	it( 'restores only once the user confirms, saying what it undoes and what it keeps', async () => {
		const { connector } = setup( {
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries } ],
			checkpoints,
		} );
		const [ first ] = await screen.findAllByRole( 'button', RESTORE );

		fireEvent.click( first );
		let dialog = await screen.findByRole( 'alertdialog', {
			name: 'Restore Bakery to before this message?',
		} );
		expect( dialog ).toHaveTextContent(
			'Everything changed in the site since then is undone, including changes made outside the chat, such as in the Site Editor or wp-admin. The site’s current state is saved as a checkpoint first.'
		);
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) );
		expect( connector.restoreCheckpoint ).not.toHaveBeenCalled();

		fireEvent.click( first );
		dialog = await screen.findByRole( 'alertdialog', {
			name: 'Restore Bakery to before this message?',
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Restore' } ) );
		await waitFor( () =>
			expect( connector.restoreCheckpoint ).toHaveBeenCalledWith( SITE.id, 'first' )
		);
		await waitFor( () =>
			expect( getVisibleToasts().map( ( toast ) => toast.title ) ).toContain( 'Bakery restored' )
		);
	} );

	it( 'notes a message whose checkpoint couldn’t be saved', async () => {
		setup( {
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ),
					entries: [ prompt( 'Add a menu page', { checkpointError: 'Disk full' } ) ],
				},
			],
		} );

		expect( await screen.findByText( 'No checkpoint was saved for this message.' ) ).toBeVisible();
		expect( screen.queryByRole( 'button', RESTORE ) ).not.toBeInTheDocument();
	} );
} );

describe( 'a site’s Checkpoints settings', () => {
	const settings = '/sites/site-1?settings=site-checkpoints';
	const rows: Checkpoint[] = [
		makeCheckpoint( {
			id: 'prompt',
			origin: { kind: 'prompt', prompt: 'Make the header brown' },
		} ),
		makeCheckpoint( { id: 'named', origin: { kind: 'manual', name: 'Before redesign' } } ),
		makeCheckpoint( { id: 'pull', origin: { kind: 'pull' } } ),
	];

	it( 'lists each checkpoint with where it came from', async () => {
		const { connector } = setup( { checkpoints: { [ SITE.id ]: rows } }, { path: settings } );

		const prompt = await screen.findByText( 'Make the header brown' );
		// A long prompt is cut to two lines, so hovering shows all of it.
		expect( prompt ).toHaveAttribute( 'title', 'Make the header brown' );
		const prompted = prompt.closest< HTMLElement >( '[data-settings-row]' )!;
		expect( screen.getByText( 'Before redesign' ) ).toBeVisible();
		expect( screen.getByText( 'Before pull' ) ).toBeVisible();
		expect(
			await screen.findByText( 'They use 3 kB, including the ones you saved yourself.' )
		).toBeVisible();

		fireEvent.click( within( prompted ).getByRole( 'button', { name: 'Delete checkpoint' } ) );
		const dialog = await screen.findByRole( 'alertdialog', { name: 'Delete checkpoint?' } );
		expect( connector.deleteCheckpoint ).not.toHaveBeenCalled();
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
		await waitFor( () =>
			expect( screen.queryByText( 'Make the header brown' ) ).not.toBeInTheDocument()
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete all' } ) );
		fireEvent.click(
			within(
				await screen.findByRole( 'alertdialog', { name: 'Delete all checkpoints of Bakery?' } )
			).getByRole( 'button', { name: 'Delete all' } )
		);
		expect( await screen.findByText( 'No checkpoints yet.' ) ).toBeVisible();
	} );

	it( 'restores a row only once the user confirms', async () => {
		const { connector } = setup( { checkpoints: { [ SITE.id ]: rows } }, { path: settings } );
		const named = ( await screen.findByText( 'Before redesign' ) ).closest< HTMLElement >(
			'[data-settings-row]'
		)!;

		fireEvent.click( within( named ).getByRole( 'button', { name: 'Restore' } ) );
		const dialog = await screen.findByRole( 'alertdialog', {
			name: 'Restore Bakery to this checkpoint?',
		} );
		expect( connector.restoreCheckpoint ).not.toHaveBeenCalled();
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Restore' } ) );

		await waitFor( () =>
			expect( connector.restoreCheckpoint ).toHaveBeenCalledWith( SITE.id, 'named' )
		);
	} );

	it( 'saves a named checkpoint', async () => {
		const { connector } = setup( { checkpoints: { [ SITE.id ]: rows } }, { path: settings } );
		expect( await screen.findByText( 'Before redesign' ) ).toBeVisible();

		fireEvent.click( screen.getByRole( 'button', { name: 'Save checkpoint…' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Save a checkpoint of Bakery' } );
		fireEvent.change( within( dialog ).getByLabelText( 'Name (optional)' ), {
			target: { value: 'Before launch' },
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Save checkpoint' } ) );

		await waitFor( () =>
			expect( connector.createCheckpoint ).toHaveBeenCalledWith( SITE.id, 'Before launch' )
		);
		expect( await screen.findByText( 'Before launch' ) ).toBeVisible();
	} );
} );

it( 'saves a checkpoint from the site menu, unnamed', async () => {
	const { connector } = setup( {}, { path: `/sites/${ SITE.id }` } );

	fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Save checkpoint…' } ) );
	const dialog = await screen.findByRole( 'dialog', { name: 'Save a checkpoint of Bakery' } );
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Save checkpoint' } ) );

	await waitFor( () =>
		expect( connector.createCheckpoint ).toHaveBeenCalledWith( SITE.id, undefined )
	);
} );

it( 'turns automatic checkpoints off in General settings', async () => {
	const { connector } = setup( {}, { path: `/sites/${ SITE.id }?settings=general` } );

	fireEvent.click(
		await screen.findByRole( 'switch', { name: 'Save checkpoints automatically' } )
	);

	await waitFor( () =>
		expect( connector.setUserPreferences ).toHaveBeenCalledWith(
			{ checkpointsEnabled: false },
			undefined
		)
	);
} );

it( 'shows no checkpoint controls where the host has no checkpoints', async () => {
	setup(
		{
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ),
					entries: [ prompt( 'Add a menu page', savedFor( 'first' ) ) ],
				},
			],
			checkpoints: { [ SITE.id ]: [ makeCheckpoint( { id: 'first' } ) ] },
			user: TEST_USER,
		},
		{ checkpoints: false }
	);

	await screen.findByText( 'Add a menu page' );
	expect( screen.queryByRole( 'button', RESTORE ) ).not.toBeInTheDocument();
	fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
	await screen.findByRole( 'menuitem', { name: 'Settings' } );
	expect( screen.queryByRole( 'menuitem', { name: 'Save checkpoint…' } ) ).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'menuitem', { name: 'Settings' } ) );
	await screen.findByRole( 'dialog', { name: 'Settings' } );
	expect( screen.queryByRole( 'tab', { name: 'Checkpoints' } ) ).not.toBeInTheDocument();
} );
