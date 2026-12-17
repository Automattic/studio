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
import { assistantTextEntry, turnClosedEntry } from '@/test/session-entries';
import { renderApp } from '@/test/render';
import type { Checkpoint, SessionEntry } from '@/data/core';
import type { FakeConnectorInitialState } from '@/test/fake-connector';

const SITE = makeSite( { id: 'site-1', name: 'Bakery' } );
const MENU = { name: 'Message actions' };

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

describe( 'Restore from a response', () => {
	const entries = [
		prompt( 'Add a menu page', savedFor( 'first' ) ),
		assistantTextEntry( 'Menu added' ),
		prompt( 'Make the header brown', savedFor( 'second' ) ),
		assistantTextEntry( 'Which shade?' ),
		// Answers a question, leaving the site unchanged, so the same checkpoint serves it.
		prompt( 'Dark brown', savedFor( 'second' ) ),
		assistantTextEntry( 'Updating the header' ),
		steer( 'Also the footer' ),
		assistantTextEntry( 'Header and footer updated' ),
		prompt( 'Use a serif font', savedFor( 'deleted' ) ),
		assistantTextEntry( 'Font changed' ),
		prompt( 'Sent before checkpoints existed' ),
		assistantTextEntry( 'Older response' ),
	];
	const checkpoints = {
		[ SITE.id ]: [ makeCheckpoint( { id: 'second' } ), makeCheckpoint( { id: 'first' } ) ],
	};

	it( 'only offers restore on the final response with an available checkpoint', async () => {
		setup( {
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries } ],
			checkpoints,
		} );

		await waitFor( () => expect( screen.getAllByRole( 'button', MENU ) ).toHaveLength( 3 ) );
		const message = ( text: string ) =>
			screen.getByText( text ).closest< HTMLElement >( '[data-message-id]' )!;
		for ( const text of [ 'Menu added', 'Which shade?', 'Header and footer updated' ] ) {
			expect( within( message( text ) ).getByRole( 'button', MENU ) ).toBeVisible();
		}
		for ( const text of [
			'Add a menu page',
			'Make the header brown',
			'Dark brown',
			'Updating the header',
			'Font changed',
			'Older response',
			'Also the footer',
			'Use a serif font',
			'Sent before checkpoints existed',
		] ) {
			expect( within( message( text ) ).queryByRole( 'button', MENU ) ).not.toBeInTheDocument();
		}
	} );

	it( 'separates restoring the site from branching the chat', async () => {
		setup( {
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ),
					entries: [
						prompt( 'Add a menu page', savedFor( 'first' ) ),
						assistantTextEntry( 'Menu added' ),
						turnClosedEntry( 'success' ),
					],
				},
			],
			checkpoints,
		} );
		fireEvent.click( await screen.findByRole( 'button', MENU ) );
		const menu = within( await screen.findByRole( 'menu' ) );
		expect( menu.getByRole( 'menuitem', { name: 'Branch in new chat' } ) ).toBeVisible();
		expect( menu.getByRole( 'separator' ) ).toBeInTheDocument();
		expect( menu.getByRole( 'menuitem', { name: 'Restore site…' } ) ).toBeVisible();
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

		await waitFor( () => expect( screen.getAllByRole( 'button', MENU ) ).toHaveLength( 3 ) );
	} );

	it( 'hides while the chat’s agent works, and comes back when it stops', async () => {
		const { connector } = setup( {
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries } ],
			checkpoints,
		} );
		await waitFor( () => expect( screen.getAllByRole( 'button', MENU ) ).toHaveLength( 3 ) );
		const run = ( event: Record< string, unknown > ) =>
			act( () =>
				connector.emit( 'onAgentEvent', {
					sessionId: 'chat',
					runId: 'run',
					event: { timestamp: new Date().toISOString(), ...event },
				} as never )
			);

		run( { type: 'run.started' } );
		await waitFor( () => expect( screen.queryByRole( 'button', MENU ) ).not.toBeInTheDocument() );

		run( { type: 'run.exited', status: 'success', code: 0 } );
		await waitFor( () => expect( screen.getAllByRole( 'button', MENU ) ).toHaveLength( 3 ) );
	} );

	it( 'restores only once the user confirms, saying what it undoes and what it keeps', async () => {
		const { connector } = setup( {
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE.id } ), entries } ],
			checkpoints,
		} );
		const [ first ] = await screen.findAllByRole( 'button', MENU );

		fireEvent.click( first );
		expect(
			within( await screen.findByRole( 'menu' ) ).queryByRole( 'separator' )
		).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Restore site…' } ) );
		let dialog = await screen.findByRole( 'alertdialog', {
			name: 'Restore Bakery to before this response?',
		} );
		expect( dialog ).toHaveTextContent(
			'Everything changed in the site since then is undone, including changes made outside the chat, such as in the Site Editor or wp-admin. The site’s current state is saved as a checkpoint first.'
		);
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) );
		expect( connector.restoreCheckpoint ).not.toHaveBeenCalled();

		fireEvent.click( first );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Restore site…' } ) );
		dialog = await screen.findByRole( 'alertdialog', {
			name: 'Restore Bakery to before this response?',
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
		expect( screen.queryByRole( 'button', MENU ) ).not.toBeInTheDocument();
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
		const withoutMessage = makeCheckpoint( {
			id: 'no-message',
			origin: { kind: 'prompt', prompt: ' ' },
			createdAt: '2026-06-04T14:24:00.000Z',
		} );
		const unnamed = makeCheckpoint( {
			id: 'unnamed',
			origin: { kind: 'manual' },
			createdAt: '2026-06-04T14:35:00.000Z',
		} );
		const attributed = makeCheckpoint( {
			id: 'attributed',
			origin: { kind: 'manual', savedBy: 'Maya Okafor' },
			createdAt: '2026-06-04T15:00:00.000Z',
		} );
		const { connector } = setup(
			{ checkpoints: { [ SITE.id ]: [ ...rows, withoutMessage, unnamed, attributed ] } },
			{ path: settings }
		);

		const prompt = await screen.findByText( 'Make the header brown' );
		// A long prompt is cut to two lines, so hovering shows all of it.
		expect( prompt ).toHaveAttribute( 'title', 'Make the header brown' );
		const prompted = prompt.closest< HTMLElement >( '[data-settings-row]' )!;
		expect( screen.getByText( 'Before redesign' ) ).toBeVisible();
		expect( screen.getByText( 'Before pull' ) ).toBeVisible();
		const beforeMessage = screen.getByRole( 'group', { name: 'Before a chat message' } );
		const messageSavedAt = new Date( withoutMessage.createdAt ).toLocaleString( 'en', {
			dateStyle: 'medium',
			timeStyle: 'short',
		} );
		expect( within( beforeMessage ).getByText( messageSavedAt ) ).toBeVisible();
		const savedAt = new Date( unnamed.createdAt ).toLocaleString( 'en', {
			dateStyle: 'medium',
			timeStyle: 'short',
		} );
		const unnamedRow = screen.getByRole( 'group', { name: savedAt } );
		expect( within( unnamedRow ).getAllByText( savedAt ) ).toHaveLength( 1 );
		expect( within( unnamedRow ).queryByText( /Saved by/ ) ).not.toBeInTheDocument();
		const author = screen.getByText( /Saved by Maya Okafor/ );
		const attributedRow = author.closest< HTMLElement >( '[data-settings-row]' )!;
		const attributedAt = new Date( attributed.createdAt ).toLocaleString( 'en', {
			dateStyle: 'medium',
			timeStyle: 'short',
		} );
		expect( attributedRow ).toHaveAccessibleName( attributedAt );
		expect( within( attributedRow ).getAllByText( attributedAt ) ).toHaveLength( 1 );
		expect( author ).toHaveTextContent( /^Saved by Maya Okafor$/ );
		const storage = screen.getByRole( 'group', { name: 'Storage' } );
		expect( await within( storage ).findByText( '6 kB on disk' ) ).toBeVisible();
		const history = screen.getByRole( 'group', { name: 'Saved checkpoints' } );
		expect(
			within( history ).queryByRole( 'button', { name: 'Delete all' } )
		).not.toBeInTheDocument();

		fireEvent.click( within( prompted ).getByRole( 'button', { name: 'Delete checkpoint' } ) );
		const dialog = await screen.findByRole( 'alertdialog', { name: 'Delete checkpoint?' } );
		expect( connector.deleteCheckpoint ).not.toHaveBeenCalled();
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
		await waitFor( () =>
			expect( screen.queryByText( 'Make the header brown' ) ).not.toBeInTheDocument()
		);

		fireEvent.click( within( storage ).getByRole( 'button', { name: 'Delete all' } ) );
		fireEvent.click(
			within(
				await screen.findByRole( 'alertdialog', { name: 'Delete all checkpoints of Bakery?' } )
			).getByRole( 'button', { name: 'Delete all' } )
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'group', { name: 'Saved checkpoints' } ) ).not.toBeInTheDocument()
		);
		expect( screen.queryByRole( 'group', { name: 'Storage' } ) ).not.toBeInTheDocument();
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

	it( 'shows the history after saving the first checkpoint', async () => {
		const { connector } = setup( {}, { path: settings } );
		const saveRow = await screen.findByRole( 'group', { name: 'Save a checkpoint now' } );
		expect( within( saveRow ).getByRole( 'button', { name: 'Learn more' } ) ).toBeVisible();
		await waitFor( () => expect( connector.getCheckpoints ).toHaveBeenCalledWith( SITE.id ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'group', { name: 'Saved checkpoints' } ) ).not.toBeInTheDocument()
		);
		expect( screen.getByRole( 'group', { name: 'Save checkpoints' } ) ).toHaveAttribute(
			'data-settings-target',
			'site-checkpoint-list'
		);

		fireEvent.click( within( saveRow ).getByRole( 'button', { name: 'Save checkpoint…' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Save a checkpoint of Bakery' } );
		fireEvent.change( within( dialog ).getByLabelText( 'Name (optional)' ), {
			target: { value: 'Before launch' },
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Save checkpoint' } ) );

		await waitFor( () =>
			expect( connector.createCheckpoint ).toHaveBeenCalledWith( SITE.id, 'Before launch' )
		);
		const history = await screen.findByRole( 'group', { name: 'Saved checkpoints' } );
		expect( await within( history ).findByText( 'Before launch' ) ).toBeVisible();
		expect( history ).toHaveAttribute( 'data-settings-target', 'site-checkpoint-list' );
		expect( screen.queryByRole( 'group', { name: 'Storage' } ) ).not.toBeInTheDocument();
		expect( within( history ).getByRole( 'button', { name: 'Delete checkpoint' } ) ).toBeVisible();
	} );
} );

it( 'saves a checkpoint from the site menu, unnamed', async () => {
	const { connector } = setup( {}, { path: `/sites/${ SITE.id }` } );

	fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Checkpoints' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Save checkpoint…' } ) );
	const dialog = await screen.findByRole( 'dialog', { name: 'Save a checkpoint of Bakery' } );
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Save checkpoint' } ) );

	await waitFor( () =>
		expect( connector.createCheckpoint ).toHaveBeenCalledWith( SITE.id, undefined )
	);
} );

it( 'opens checkpoint history for the site whose sidebar menu was used', async () => {
	const other = makeSite( { id: 'other', name: 'Bakery test site' } );
	setup(
		{
			sites: [ SITE, other ],
			checkpoints: {
				[ other.id ]: [
					makeCheckpoint( { origin: { kind: 'manual', name: 'Before changing themes' } } ),
				],
			},
		},
		{ path: `/sites/${ SITE.id }` }
	);

	fireEvent.contextMenu( await screen.findByRole( 'button', { name: other.name } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Checkpoints' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'View checkpoints' } ) );

	const settings = await screen.findByRole( 'tabpanel', { name: 'Checkpoints' } );
	expect( await within( settings ).findByText( 'Before changing themes' ) ).toBeVisible();
} );

it( 'shares the automatic checkpoint preference between site and app settings', async () => {
	const { connector } = setup( {}, { path: `/sites/${ SITE.id }?settings=site-checkpoints` } );
	const label = 'Save checkpoints automatically';
	const scope = await screen.findByRole( 'tablist', { name: 'Settings scope' } );
	const sitePanel = await screen.findByRole( 'tabpanel', { name: 'Checkpoints' } );
	const siteSwitch = await within( sitePanel ).findByRole( 'switch', { name: label } );
	expect( siteSwitch ).toBeChecked();
	expect( siteSwitch ).toHaveAccessibleDescription(
		expect.stringContaining( 'Applies to all sites.' )
	);
	const setPreferences = connector.setUserPreferences.getMockImplementation()!;
	let finishSaving!: () => void;
	const saving = new Promise< void >( ( resolve ) => ( finishSaving = resolve ) );
	connector.setUserPreferences.mockImplementationOnce( async ( ...args ) => {
		await saving;
		await setPreferences( ...args );
	} );
	fireEvent.click( siteSwitch );
	await waitFor( () => expect( siteSwitch ).not.toBeChecked() );

	// Opening General may fetch preferences before the site panel's save finishes.
	fireEvent.click( within( scope ).getByRole( 'tab', { name: 'App' } ) );
	const general = await screen.findByRole( 'tabpanel', { name: 'General' } );
	const appSwitch = await within( general ).findByRole( 'switch', { name: label } );
	expect( appSwitch ).not.toBeChecked();
	expect( appSwitch ).toHaveAttribute( 'aria-disabled', 'true' );
	await act( async () => finishSaving() );
	await waitFor( () => expect( appSwitch ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
	await waitFor( () => expect( appSwitch ).not.toBeChecked() );
	fireEvent.click( appSwitch );

	await waitFor( () =>
		expect( connector.setUserPreferences ).toHaveBeenLastCalledWith(
			{ checkpointsEnabled: true },
			undefined
		)
	);
	fireEvent.click( within( scope ).getByRole( 'tab', { name: 'Site' } ) );
	const reopened = await screen.findByRole( 'tabpanel', { name: 'Checkpoints' } );
	expect( await within( reopened ).findByRole( 'switch', { name: label } ) ).toBeChecked();
} );

it( 'opens the existing automatic checkpoints link before adding any sites', async () => {
	const { connector } = setup( { sites: [], sessions: [] }, { path: '/sites' } );
	await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
	act( () => connector.emit( 'onOpenSettings', { settingId: 'checkpoints-enabled' } ) );

	const panel = await screen.findByRole( 'tabpanel', { name: 'General' } );
	const toggle = await within( panel ).findByRole( 'switch', {
		name: 'Save checkpoints automatically',
	} );
	await waitFor( () => expect( toggle ).toHaveFocus() );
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
	expect( screen.queryByRole( 'button', MENU ) ).not.toBeInTheDocument();
	fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
	await screen.findByRole( 'menuitem', { name: 'Settings' } );
	expect( screen.queryByRole( 'menuitem', { name: 'Checkpoints' } ) ).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'menuitem', { name: 'Settings' } ) );
	await screen.findByRole( 'dialog', { name: 'Settings' } );
	expect( screen.queryByRole( 'tab', { name: 'Checkpoints' } ) ).not.toBeInTheDocument();
} );
