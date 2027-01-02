import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { getSiteBotId } from '@studio/common/sites/bots';
import { setComposerText } from '@/test/composer-input';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { mockNarrowWorkspace, renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';

it.each( [ true, false ] )(
	'groups local, siteless and orphaned chats only with Multiplayer on (%s)',
	async ( multiplayer ) => {
		const connector = createFakeConnector( {
			user: TEST_USER,
			sites: [ makeSite( { id: 'one', name: 'Local site' } ) ],
			preferences: { multiplayer },
			sessions: [
				[ 'local', 'one' ],
				[ 'main', 'one' ],
				[ 'siteless', undefined ],
				[ 'orphaned', 'gone' ],
			].map( ( [ id, ownerSiteId ] ) => ( {
				summary: makeSession( { id, ownerSiteId, title: id, isChannelMain: id === 'main' } ),
				entries: [],
			} ) ),
		} );
		const view = renderApp( { connector, path: '/sessions/local' } );
		const sidebar = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		if ( ! multiplayer ) {
			expect( await screen.findByRole( 'group', { name: 'Recent' } ) ).toBeVisible();
			expect(
				sidebar.getByRole( 'button', { name: 'New chat for Local site' } )
			).toBeInTheDocument();
			expect( sidebar.getByRole( 'button', { name: 'Main' } ) ).toBeVisible();
			expect( screen.queryByRole( 'button', { name: 'General' } ) ).not.toBeInTheDocument();
			return;
		}
		const local = within( await sidebar.findByRole( 'group', { name: 'General threads' } ) );
		expect( local.getByRole( 'button', { name: 'Local', current: 'page' } ) ).toBeVisible();
		expect( screen.queryByRole( 'group', { name: 'Recent' } ) ).not.toBeInTheDocument();
		expect( sidebar.queryByRole( 'button', { name: /New chat/ } ) ).not.toBeInTheDocument();
		const organization = within( screen.getByRole( 'group', { name: 'Channels' } ) );
		await view.user.click( organization.getByRole( 'button', { name: 'Threads for General' } ) );
		for ( const name of [ 'Siteless', 'Orphaned' ] ) {
			expect( organization.getByRole( 'button', { name } ) ).toBeVisible();
		}
		await view.user.click( organization.getByRole( 'button', { name: 'Orphaned' } ) );
		expect(
			await screen.findByRole( 'button', { name: 'Orphaned', current: 'page' } )
		).toBeVisible();
	}
);

it.each( [ { channelId: '2' }, { ownerSiteId: 'one' }, {} ] )(
	'starts a thread in the open channel (%j)',
	async ( placement ) => {
		const connector = createFakeConnector(
			{
				user: TEST_USER,
				sites: [ makeSite( { id: 'one' } ) ],
				preferences: { multiplayer: true },
				sessions: [
					{
						summary: makeSession( { id: 'open', isChannelMain: true, ...placement } ),
						entries: [],
					},
				],
			},
			{ getOrganizationChannels: async () => [ { id: '2', name: 'Planning' } ] }
		);
		const view = renderApp( { connector, path: '/sessions/open' } );
		await screen.findByRole( 'combobox' );
		act( () => connector.emit( 'onNewChat' ) );
		await waitFor( () =>
			expect( view.history.location.pathname ).toMatch( /^\/sessions\/session-/ )
		);
		const thread = ( await connector.getSessions() ).find( ( chat ) => chat.id !== 'open' )!;
		expect( thread.channelId ).toBe( 'channelId' in placement ? placement.channelId : undefined );
		expect( thread.ownerSiteId ).toBe(
			'ownerSiteId' in placement ? placement.ownerSiteId : undefined
		);
		expect( thread.isChannelMain ).toBeFalsy();
	}
);

it( 'saves bots from the sidebar without creating the local channel’s main chat', async () => {
	let overrides = {};
	const connector = createFakeConnector(
		{ user: TEST_USER, sites: [ makeSite( { id: 'one' } ) ], preferences: { multiplayer: true } },
		{
			getOrganizationChannels: async () => [ { id: '2', name: 'Planning' } ],
			changeOrganizationChannel: async () => ( { channels: [ { id: '2', name: 'Planning' } ] } ),
			getOrganizationBots: async () => [ { id: 'helper', name: 'Helper' } ],
			getOrganizationChatMembers: async ( { changes } ) => {
				if ( changes ) overrides = changes.helper ?? {};
				return { helper: { policy: { respond: 'mention', ...overrides }, overrides } };
			},
		}
	);
	const { user, history } = renderApp( { connector, path: '/sites/one' } );
	const location = history.location.pathname;
	await user.click( await screen.findByRole( 'button', { name: 'Channel actions for Planning' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Bots in this channel' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Bots in this channel' } ) );
	await user.click( await dialog.findByRole( 'button', { name: /^Helper/ } ) );
	expect( dialog.queryByRole( 'combobox', { name: 'Where bots answer' } ) ).not.toBeInTheDocument();
	await user.click( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) );
	await user.click( await screen.findByRole( 'option', { name: 'When it fits a rule' } ) );
	const rule = dialog.getByRole( 'textbox', { name: 'What should Helper answer?' } );
	await user.type( rule, 'Questions about bread' );
	const settings = dialog.getByRole( 'button', { name: 'Edit bot everywhere' } );
	await user.click( settings );
	await screen.findByRole( 'dialog', { name: 'Edit bot' } );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( settings ).toHaveFocus() );
	expect( rule ).toHaveValue( 'Questions about bread' );
	await user.keyboard( '{Escape}' );
	const discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( discard.getByRole( 'button', { name: 'Cancel' } ) );
	await user.click( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) );
	await user.click( await screen.findByRole( 'option', { name: 'Never' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () =>
		expect(
			screen.queryByRole( 'dialog', { name: 'Bots in this channel' } )
		).not.toBeInTheDocument()
	);
	expect( connector.getOrganizationChatMembers ).toHaveBeenCalledWith( { channel: '2' } );
	expect( connector.getOrganizationChatMembers ).toHaveBeenCalledWith( {
		channel: '2',
		changes: { helper: expect.objectContaining( { respond: 'never' } ) },
	} );
	expect( history.location.pathname ).toBe( location );
	expect( connector.createSession ).not.toHaveBeenCalled();
	expect( await connector.getSessions() ).toEqual( [] );

	await user.click( screen.getByRole( 'button', { name: 'Planning' } ) );
	await user.click( await screen.findByRole( 'button', { name: 'Members' } ) );
	const members = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
	await user.click( await members.findByRole( 'button', { name: /^Helper/ } ) );
	expect( members.getByRole( 'combobox', { name: 'When Helper answers' } ) ).toHaveTextContent(
		'Never'
	);
} );

it.each( [ undefined, 'one' ] )(
	'shares General’s sidebar settings with Members (%s)',
	async ( site ) => {
		if ( site ) mockNarrowWorkspace();
		const id = site ? getSiteBotId( site, 'helper' ) : 'helper';
		let overrides = {};
		const connector = createFakeConnector(
			{
				user: TEST_USER,
				sites: [ makeSite( { id: 'one', name: 'My site', running: true } ) ],
				preferences: { multiplayer: true },
			},
			{
				getOrganizationChannels: async () => [ { id: '2', name: 'General' } ],
				changeOrganizationChannel: async () => ( { channels: [] } ),
				getOrganizationBots: async () => ( site ? [] : [ { id, name: 'Helper' } ] ),
				getSiteAgents: async () => [ { id: 'helper', name: 'Helper' } ],
				getOrganizationChatMembers: async ( input ) => {
					if ( input.general && input.site === site && input.changes )
						overrides = input.changes[ id ] ?? {};
					return {
						[ id ]: {
							policy: {
								respond: 'mention',
								...( input.general && input.site === site && overrides ),
							},
							overrides,
							policySource: {},
						},
					};
				},
			}
		);
		const { user, history } = renderApp( { connector, path: '/workspace/sites' } );
		const name = site ? 'General' : 'General (default)';
		const sidebar = within(
			await screen.findByRole( 'group', { name: site ? 'Sites' : 'Channels' } )
		);
		if ( site )
			await user.click( await sidebar.findByRole( 'button', { name: 'Chats for My site' } ) );
		const location = history.location.pathname;
		const menu = await sidebar.findByRole( 'button', { name: `Channel actions for ${ name }` } );
		act( () => menu.focus() );
		await user.keyboard( '{Enter}' );
		expect(
			( await screen.findAllByRole( 'menuitem' ) ).map( ( item ) => item.textContent )
		).toEqual( [ 'New thread', 'Bots in this channel' ] );
		await user.click( screen.getByRole( 'menuitem', { name: 'Bots in this channel' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Bots in this channel' } ) );
		await user.click( await dialog.findByRole( 'button', { name: /^Helper/ } ) );
		await user.click( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) );
		await user.click( await screen.findByRole( 'option', { name: 'Never' } ) );
		await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () => expect( menu ).toHaveFocus() );
		expect( history.location.pathname ).toBe( location );
		expect( connector.createSession ).not.toHaveBeenCalled();

		await user.click( sidebar.getByRole( 'button', { name } ) );
		await user.click( await screen.findByRole( 'button', { name: 'Members' } ) );
		const members = await screen.findByRole( 'dialog', { name: 'Members' } );
		expect( members ).toHaveAccessibleDescription(
			`These settings apply to #${ name } and its threads.`
		);
		await user.click( await within( members ).findByRole( 'button', { name: /^Helper/ } ) );
		expect(
			within( members ).getByRole( 'combobox', { name: 'When Helper answers' } )
		).toHaveTextContent( 'Never' );
	}
);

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
	const view = renderApp( { connector, path: '/workspace/sites' } );
	await screen.findByRole( 'group', { name: 'Sites' } );
	expect(
		within( await screen.findByRole( 'group', { name: 'Channels' } ) ).getByRole( 'button', {
			name: 'General',
		} )
	).toBeVisible();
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

	const reloaded = renderApp( { connector, path: '/workspace/sites' } );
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

it( 'opens a channel’s chat at once, and deletes it while another channel is busy', async () => {
	let channels = [
		{ id: '2', name: 'Planning' },
		{ id: '3', name: 'Launch' },
	];
	let failed = false;
	const main = ( id: string, channelId: string ) => ( {
		summary: makeSession( { id, channelId, isChannelMain: true, firstPrompt: 'Our plan' } ),
		entries: [
			promptEntry( 'Our plan' ),
			assistantTextEntry( 'Noted.' ),
			turnClosedEntry( 'success' ),
		],
	} );
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sessions: [ main( 'planning', '2' ), main( 'launch', '3' ) ],
		},
		{
			getOrganizationChannels: async () => channels,
			changeOrganizationChannel: async ( change ) => {
				if ( change.action !== 'delete' ) throw new Error( 'Expected a deletion' );
				if ( ! failed ) {
					failed = true;
					throw new Error( 'Try again.' );
				}
				channels = channels.filter( ( { id } ) => id !== change.id );
				return { channels };
			},
		}
	);
	const { user, history } = renderApp( { connector, path: '/sessions/launch' } );
	await user.click( await screen.findByRole( 'button', { name: 'Planning' } ) );
	await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/planning' ) );
	expect( connector.createSession ).not.toHaveBeenCalled();
	const reply = ( await screen.findByText( 'Noted.' ) ).closest< HTMLElement >(
		'[data-message-id]'
	)!;
	await user.click( within( reply ).getByRole( 'button', { name: 'Message actions' } ) );
	expect( await screen.findByRole( 'menuitem', { name: 'Branch in new chat' } ) ).toBeVisible();
	await user.keyboard( '{Escape}' );
	act( () =>
		connector.emit( 'onAgentEvent', {
			sessionId: 'launch',
			runId: 'launch-run',
			event: { type: 'run.started', timestamp: new Date().toISOString() },
		} )
	);

	await user.click( screen.getByRole( 'button', { name: 'Channel actions for Planning' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Delete channel' } ) );
	const dialog = within( await screen.findByRole( 'alertdialog' ) );
	await user.click( dialog.getByRole( 'button', { name: 'Delete' } ) );
	expect( await dialog.findByText( 'Try again.' ) ).toBeVisible();
	await user.click( dialog.getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () => expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument() );
	expect( await screen.findByText( 'This channel was deleted' ) ).toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'Message actions' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'Reply in thread' } ) ).not.toBeInTheDocument();
} );
