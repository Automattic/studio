import { act, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { UiControlAction, UiControlResult } from '@studio/agent/protocol/ui-control';
import type { AgentRunEvent, AiSessionSummary, UserPreferences } from '@/data/core';
import type { ConnectorOverrides } from '@/test/in-memory-connector';

const NOW = '2026-07-01T00:00:00.000Z';

// The app on a chat of a running site, and `ask`, which sends it what the agent asks and
// returns what it answers.
async function setup(
	overrides: ConnectorOverrides = {},
	sites = [ makeSite( { id: 'one', name: 'First', running: true } ) ],
	preferences: Partial< UserPreferences > = {},
	moreSessions: { summary: AiSessionSummary; entries: never[] }[] = []
) {
	const connector = createFakeConnector(
		{
			sites,
			preferences,
			sessions: [
				{ summary: makeSession( { id: 'chat', ownerSiteId: 'one', title: 'Now' } ), entries: [] },
				{ summary: makeSession( { id: 'old', ownerSiteId: 'one', title: 'Before' } ), entries: [] },
				{ summary: makeSession( { id: 'busy', ownerSiteId: 'one', title: 'Busy' } ), entries: [] },
				{ summary: makeSession( { id: 'far', ownerSiteId: 'two', title: 'Far' } ), entries: [] },
				...moreSessions,
			],
		},
		overrides
	);
	const view = renderApp( { connector, path: '/sessions/chat' } );
	await screen.findByRole( 'button', { name: 'Site menu' } );
	const send = ( event: AgentRunEvent[ 'event' ], sessionId = 'chat' ) =>
		act( () =>
			connector.emit( 'onAgentEvent', {
				runId: `run-${ sessionId }`,
				sessionId,
				event,
			} as AgentRunEvent )
		);
	let requests = 0;
	const ask = async ( action: UiControlAction, sessionId = 'chat' ) => {
		const requestId = `request-${ ++requests }`;
		send( { type: 'ui.request', timestamp: NOW, requestId, action }, sessionId );
		const answers = connector.answerAgentUiRequest!.mock.calls;
		await waitFor( () =>
			expect( answers.some( ( call ) => call[ 1 ] === requestId ) ).toBe( true )
		);
		return answers.find( ( call ) => call[ 1 ] === requestId )![ 2 ] as UiControlResult;
	};
	return { ...view, connector, send, ask };
}

const tabNames = () => screen.queryAllByRole( 'tab' ).map( ( tab ) => tab.textContent );

it( 'opens, focuses and closes tabs for the agent, and tells it which tabs are open', async () => {
	const { ask } = await setup();

	const opened = await ask( { type: 'tabs.open', kind: 'email' } );
	const emailTab = await screen.findByRole( 'tab', { name: 'Email log' } );
	expect( emailTab ).toHaveAttribute( 'aria-selected', 'true' );
	expect( opened ).toMatchObject( {
		ok: true,
		data: { tabs: [ { kind: 'frontend' }, { kind: 'email', selected: true } ] },
	} );

	const state = await ask( { type: 'state.get' } );
	expect( state ).toMatchObject( {
		ok: true,
		data: { siteId: 'one', siteName: 'First', sessionId: 'chat', panel: 'open' },
	} );
	const [ first ] = ( state as { data: { tabs: { id: string }[] } } ).data.tabs;

	await ask( { type: 'tabs.focus', tabId: first.id } );
	await waitFor( () => expect( emailTab ).toHaveAttribute( 'aria-selected', 'false' ) );

	// WP Admin opens through a sign-in link, which the agent doesn't see.
	expect(
		await ask( { type: 'tabs.open', kind: 'admin', path: '/wp-admin/plugins.php' } )
	).toMatchObject( {
		data: {
			tabs: expect.arrayContaining( [
				expect.objectContaining( { kind: 'admin', path: '/wp-admin/plugins.php' } ),
			] ),
		},
	} );

	expect( await ask( { type: 'tabs.focus', tabId: 'gone' } ) ).toMatchObject( { ok: false } );

	expect( await ask( { type: 'tabs.browser', command: 'reload' } ) ).toMatchObject( { ok: true } );
	expect( await ask( { type: 'tabs.browser', command: 'back' } ) ).toMatchObject( {
		ok: false,
		error: expect.stringContaining( 'no page to go back to' ),
	} );

	await ask( { type: 'tabs.close', all: true } );
	await waitFor( () => expect( tabNames() ).toEqual( [] ) );
	expect( await screen.findByRole( 'button', { name: 'Show panel' } ) ).toBeVisible();
} );

it.each( [
	[
		'staff',
		{
			data: {
				tabs: expect.arrayContaining( [
					expect.objectContaining( { kind: 'staff', path: '/wp-admin/' } ),
				] ),
			},
		},
	],
	[ undefined, { ok: false, error: expect.stringContaining( 'no Staff account' ) } ],
] )( 'opens WP Admin as the Staff account of a site (%s)', async ( staffAdmin, answer ) => {
	const { ask } = await setup( {}, [ makeSite( { id: 'one', running: true, staffAdmin } ) ] );
	expect( await ask( { type: 'tabs.open', kind: 'staff' } ) ).toMatchObject( answer );
} );

it( 'opens a terminal tab for the agent, names its terminal, and ends it with the tab', async () => {
	const terminals = {
		open: vi.fn().mockResolvedValue( {
			id: 'term-1',
			siteId: 'one',
			title: 'zsh',
			cwd: '/sites/first',
			openedBy: 'user',
			status: 'idle',
			exitCode: null,
			cols: 80,
			rows: 24,
		} ),
		snapshot: vi.fn().mockResolvedValue( null ),
		write: vi.fn(),
		resize: vi.fn(),
		close: vi.fn().mockResolvedValue( undefined ),
		look: vi.fn().mockResolvedValue( null ),
		onEvent: () => () => {},
	};
	const { ask } = await setup( { terminals }, undefined, {
		experimentalFeatures: { terminal: true },
	} as Partial< UserPreferences > );

	const opened = await ask( { type: 'tabs.open', kind: 'terminal' } );
	expect( opened ).toMatchObject( {
		ok: true,
		data: {
			tabs: [
				{ kind: 'frontend' },
				{ kind: 'terminal', path: null, terminalId: 'term-1', selected: true },
			],
		},
	} );
	expect( terminals.open ).toHaveBeenCalledWith( 'one' );
	await waitFor( () => expect( tabNames() ).toHaveLength( 2 ) );
	const { id } = ( opened as { data: { tabs: { id: string }[] } } ).data.tabs[ 1 ];

	// A terminal has no page to go to.
	expect( await ask( { type: 'tabs.navigate', tabId: id, path: '/about/' } ) ).toMatchObject( {
		ok: false,
		error: expect.stringContaining( 'terminal tab shows no page' ),
	} );
	expect( await ask( { type: 'state.get' } ) ).toMatchObject( {
		data: { tabs: [ {}, { kind: 'terminal', terminalId: 'term-1' } ] },
	} );

	await ask( { type: 'tabs.close', tabIds: [ id ] } );
	await waitFor( () => expect( terminals.close ).toHaveBeenCalledWith( 'term-1' ) );
} );

it( 'refuses a terminal tab where the app has no terminals, or the feature is off', async () => {
	const refused = { ok: false, error: 'This site has no terminal tab.' };
	const first = await setup();
	expect( await first.ask( { type: 'tabs.open', kind: 'terminal' } ) ).toMatchObject( refused );
	first.unmount();

	const open = vi.fn();
	const { ask } = await setup( { terminals: { open, onEvent: () => () => {} } as never } );
	expect( await ask( { type: 'tabs.open', kind: 'terminal' } ) ).toMatchObject( refused );
	expect( open ).not.toHaveBeenCalled();
} );

it( 'opens the settings on a section, and names the sections when one does not exist', async () => {
	const { ask } = await setup();

	await ask( { type: 'dialogs.open', dialog: 'settings', section: 'appearance' } );
	expect( await screen.findByRole( 'dialog' ) ).toHaveTextContent( 'Appearance' );
	expect( await ask( { type: 'state.get' } ) ).toMatchObject( {
		data: { settings: 'appearance' },
	} );

	expect(
		await ask( { type: 'dialogs.open', dialog: 'settings', section: 'colors' } )
	).toMatchObject( {
		ok: false,
		error: expect.stringContaining( 'The sections: general, appearance' ),
	} );

	await ask( { type: 'dialogs.close' } );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
} );

it( 'shows the settings the agent saved in the config file', async () => {
	const { send, connector } = await setup( { answerAgentUiRequest: undefined } );
	const root = document.documentElement;
	connector.state.preferences.colorScheme = 'light';
	send( { type: 'settings.changed', timestamp: NOW, keys: [ 'colorScheme' ] } );
	await waitFor( () => expect( root.dataset.colorScheme ).toBe( 'light' ) );

	connector.state.preferences.colorScheme = 'dark';
	send( { type: 'settings.changed', timestamp: NOW, keys: [ 'colorScheme' ] } );
	await waitFor( () => expect( root.dataset.colorScheme ).toBe( 'dark' ) );
} );

it( 'lists and archives chats, but not one that is running or on screen', async () => {
	const { ask, send, connector } = await setup();

	expect( await ask( { type: 'chats.list', siteId: 'one' } ) ).toMatchObject( {
		data: {
			chats: expect.arrayContaining( [
				expect.objectContaining( { id: 'old', title: 'Before', archived: false } ),
			] ),
		},
	} );

	send( { type: 'run.started', timestamp: NOW }, 'busy' );
	expect(
		await ask( { type: 'chats.update', sessionId: 'busy', patch: { archived: true } } )
	).toMatchObject( { ok: false, error: expect.stringContaining( 'running' ) } );
	expect(
		await ask( { type: 'chats.update', sessionId: 'chat', patch: { archived: true } } )
	).toMatchObject( { ok: false, error: expect.stringContaining( 'on screen' ) } );

	expect(
		await ask( { type: 'chats.update', sessionId: 'old', patch: { archived: true } } )
	).toMatchObject( { ok: true, data: { id: 'old', archived: true } } );
	expect(
		connector.state.sessions.find( ( { summary } ) => summary.id === 'old' )?.summary
	).toMatchObject( { archived: true } );
	expect( await ask( { type: 'chats.list', archived: true } ) ).toMatchObject( {
		data: { chats: [ expect.objectContaining( { id: 'old' } ) ] },
	} );
} );

it( 'never takes the user out of the chat on screen', async () => {
	const { ask, history } = await setup( undefined, [
		makeSite( { id: 'one', name: 'First', running: true } ),
		makeSite( { id: 'two', name: 'Second', running: true } ),
	] );
	const onTheChat = () => {
		expect( history.location.pathname ).toBe( '/sessions/chat' );
		expect( screen.getByRole( 'combobox', { name: /^Message/ } ) ).toBeVisible();
	};

	await ask( { type: 'tabs.open', kind: 'admin' } );
	await screen.findByRole( 'tab', { selected: true } );
	onTheChat();

	// Actions an older agent could still send: another site's tab, a move, a panel that hides the chat.
	for ( const action of [
		{ type: 'tabs.open', siteId: 'two', kind: 'email' },
		{ type: 'navigate', to: 'site', siteId: 'two' },
		{ type: 'navigate', to: 'chat', sessionId: 'old' },
		{ type: 'navigate', to: 'new-chat' },
		{ type: 'layout.set', panel: 'fullscreen' },
	] ) {
		await ask( action as never );
		onTheChat();
	}
	expect( await ask( { type: 'navigate', to: 'chat', sessionId: 'old' } as never ) ).toMatchObject(
		{
			ok: false,
		}
	);
	expect( await ask( { type: 'layout.set', panel: 'fullscreen' } as never ) ).toMatchObject( {
		ok: false,
	} );
	expect( await ask( { type: 'state.get' } ) ).toMatchObject( {
		data: { siteId: 'one', sessionId: 'chat', panel: 'open' },
	} );

	await ask( { type: 'dialogs.open', dialog: 'add-site' } );
	expect( await screen.findByRole( 'dialog' ) ).toBeVisible();
	expect( history.location.pathname ).toBe( '/sessions/chat' );
} );

it( 'does not start a stopped site to open a tab, which could hide the chat', async () => {
	const { ask, connector, history } = await setup(
		{},
		[ makeSite( { id: 'one', name: 'First', running: false } ) ],
		{ openChatOnSiteStart: false }
	);

	expect( await ask( { type: 'tabs.open', kind: 'frontend' } ) ).toMatchObject( {
		ok: false,
		error: expect.stringContaining( 'site_start' ),
	} );
	expect( await ask( { type: 'layout.set', panel: 'open' } ) ).toMatchObject( { ok: false } );
	expect( connector.state.sites[ 0 ].running ).toBe( false );
	expect( history.location.pathname ).toBe( '/sessions/chat' );
	expect( screen.getByRole( 'combobox', { name: /^Message/ } ) ).toBeVisible();
} );

it( 'changes nothing on screen for a chat whose site the user is not looking at', async () => {
	const { ask } = await setup( {}, [
		makeSite( { id: 'one', name: 'First', running: true } ),
		makeSite( { id: 'two', name: 'Second', running: true } ),
	] );
	const refused = { ok: false, error: expect.stringContaining( 'not on screen' ) };

	expect( await ask( { type: 'tabs.open', kind: 'email' }, 'far' ) ).toMatchObject( refused );
	expect( await ask( { type: 'layout.set', panel: 'closed' }, 'far' ) ).toMatchObject( refused );
	expect( await ask( { type: 'dialogs.open', dialog: 'add-site' }, 'far' ) ).toMatchObject(
		refused
	);
	expect( await ask( { type: 'state.get' }, 'far' ) ).toMatchObject( refused );
	expect( tabNames() ).not.toContain( 'Email log' );
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();

	// What is not on screen still works: its own title.
	expect(
		await ask( { type: 'chats.update', sessionId: 'far', patch: { title: 'Renamed' } }, 'far' )
	).toMatchObject( { ok: true, data: { title: 'Renamed' } } );
} );

it( 'leaves the app alone where the agent has no way to drive it', async () => {
	const { send } = await setup( { answerAgentUiRequest: undefined } );
	const before = tabNames();

	send( {
		type: 'ui.request',
		timestamp: NOW,
		requestId: 'request-1',
		action: { type: 'tabs.open', kind: 'email' },
	} );
	await act( () => new Promise( ( resolve ) => setTimeout( resolve, 50 ) ) );
	expect( tabNames() ).toEqual( before );
} );

it( 'offers channels and the settings of bots only with Multiplayer mode on', async () => {
	const channel = {
		summary: makeSession( { id: 'channel', ownerSiteId: 'one', title: 'Team', channelId: 'team' } ),
		entries: [],
	};
	const ask = async ( multiplayer: boolean ) => {
		const app = await setup( {}, undefined, { multiplayer }, [ channel ] );
		const answers = [
			await app.ask( { type: 'chats.list' } ),
			await app.ask( { type: 'dialogs.open', dialog: 'settings', section: 'nothing' } ),
		];
		app.unmount();
		return JSON.stringify( answers );
	};

	const off = await ask( false );
	expect( off ).not.toContain( '"Team"' );
	expect( off ).not.toContain( 'automations' );

	const on = await ask( true );
	expect( on ).toContain( '"Team"' );
	expect( on ).toContain( 'automations' );
} );

it( 'hides and shows the sidebar, but not behind an open dialog', async () => {
	const { ask } = await setup();
	const sidebar = async () =>
		( ( await ask( { type: 'state.get' } ) ) as { data: { sidebar: string } } ).data.sidebar;
	expect( await sidebar() ).toBe( 'open' );

	await ask( { type: 'sidebar.set-open', open: false } );
	expect( await screen.findByRole( 'button', { name: 'Show sidebar' } ) ).toBeVisible();
	expect( await sidebar() ).toBe( 'closed' );
	await ask( { type: 'sidebar.set-open', open: false } );
	expect( await sidebar() ).toBe( 'closed' );

	await ask( { type: 'dialogs.open', dialog: 'settings' } );
	await screen.findByRole( 'dialog' );
	expect( await ask( { type: 'sidebar.set-open', open: true } ) ).toMatchObject( {
		ok: false,
		error: expect.stringContaining( 'dialog' ),
	} );
	await ask( { type: 'dialogs.close' } );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );

	await ask( { type: 'sidebar.set-open', open: true } );
	await waitFor( async () => expect( await sidebar() ).toBe( 'open' ) );
} );

it( 'pins and unpins sites and chats, and keeps the pins the user made', async () => {
	const { ask, connector } = await setup( {}, undefined, { sidebarPins: [ 'chat:far' ] } );
	const pins = () => connector.state.preferences.sidebarPins;

	await ask( { type: 'site.pin', siteId: 'one', pinned: true } );
	await ask( { type: 'chats.update', sessionId: 'old', patch: { pinned: true } } );
	expect( pins() ).toEqual( [ 'chat:far', 'site:one', 'chat:old' ] );
	expect( await ask( { type: 'chats.list', siteId: 'one' } ) ).toMatchObject( {
		data: {
			chats: expect.arrayContaining( [ expect.objectContaining( { id: 'old', pinned: true } ) ] ),
		},
	} );

	await ask( { type: 'site.pin', siteId: 'one', pinned: false } );
	await ask( { type: 'chats.update', sessionId: 'old', patch: { pinned: false } } );
	expect( pins() ).toEqual( [ 'chat:far' ] );
} );

it( 'collapses the sites, and says so when none is unfolded', async () => {
	const { ask } = await setup();
	expect( await ask( { type: 'sidebar.collapse-sites' } ) ).toMatchObject( {
		ok: false,
		error: expect.stringContaining( 'Nothing to collapse' ),
	} );
} );

it( 'renames a tab, which keeps its name on another page until the name is cleared', async () => {
	const { ask } = await setup();
	await ask( { type: 'tabs.open', kind: 'email' } );
	await screen.findByRole( 'tab', { name: 'Email log' } );

	expect( await ask( { type: 'tabs.rename', name: ' Orders ' } ) ).toMatchObject( {
		data: { tabs: [ {}, { kind: 'email', title: 'Orders', selected: true } ] },
	} );
	expect( await screen.findByRole( 'tab', { name: 'Orders' } ) ).toBeVisible();

	await ask( { type: 'tabs.navigate', path: '/wp-admin/plugins.php' } );
	expect( await ask( { type: 'state.get' } ) ).toMatchObject( {
		data: { tabs: [ {}, { kind: 'admin', title: 'Orders' } ] },
	} );
	expect( tabNames() ).toContain( 'Orders' );

	await ask( { type: 'tabs.rename', name: '' } );
	await waitFor( () => expect( tabNames() ).not.toContain( 'Orders' ) );

	expect( await ask( { type: 'tabs.rename', tabId: 'gone', name: 'X' } ) ).toMatchObject( {
		ok: false,
	} );
	await ask( { type: 'layout.set', panel: 'closed' } );
	expect( await ask( { type: 'tabs.rename', name: 'X' } ) ).toMatchObject( { ok: false } );
} );
