import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { setComposerText } from '@/test/composer-input';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import type { SessionEntry, SyncSite, UserPreferences } from '@/data/core';
import type { SiteAgent } from '@studio/providers';

const siteId = 'wpcom:123';
const COMPOSER = { name: 'Message WordPress Studio' };

it( 'switches agents in an existing site chat and restores the saved selection on reopen', async () => {
	const connector = connectorWithAgents( [
		{ id: 'editor', name: 'Editor' },
		{ id: 'reviewer', name: 'Reviewer' },
	] );
	const path = '/sessions/chat';
	const view = renderApp( { connector, path } );
	const picker = await screen.findByRole( 'button', { name: 'Agent' } );
	expect( picker ).toBeEnabled();
	expect( picker ).toHaveTextContent( 'Editor' );
	fireEvent.click( picker );
	const menu = within( await screen.findByRole( 'menu', { name: 'Choose an agent' } ) );
	expect( menu.queryByRole( 'menuitemradio', { name: 'Studio' } ) ).not.toBeInTheDocument();
	fireEvent.click( menu.getByRole( 'menuitemradio', { name: 'Reviewer' } ) );
	await waitFor( () => expect( picker ).toHaveTextContent( 'Reviewer' ) );
	expect( connector.setSessionSiteAgent ).toHaveBeenCalledWith( 'chat', { agentId: 'reviewer' } );
	expect( ( await connector.getSession( 'chat' ) ).entries.at( -1 ) ).toMatchObject( {
		customType: 'studio.site_agent',
		data: { siteId, agentId: 'reviewer' },
	} );
	view.unmount();

	renderApp( { connector, path } );
	expect( await screen.findByRole( 'button', { name: 'Agent' } ) ).toHaveTextContent( 'Reviewer' );
	expect( screen.getByText( 'Editor' ) ).toBeVisible();
	expect( screen.getByText( 'retired-agent' ) ).toBeVisible();
} );

it( 'shows a bot’s steps where they happened when no reply matches them', async () => {
	const connector = connectorWithAgents( [ { id: 'editor', name: 'Editor' } ] );
	connector.state.preferences.multiplayer = true;
	const { entries } = connector.state.sessions[ 0 ];
	entries.forEach( ( entry, index ) => {
		entry.timestamp = `2026-06-05T12:0${ index }:00.000Z`;
	} );
	connector.getSiteConversation.mockResolvedValue( {
		id: 'chat',
		messages: [
			{
				id: 'step',
				runId: 'stopped',
				role: 'assistant',
				text: '',
				createdAt: '2026-06-05T12:03:30.000Z',
				step: { kind: 'call', callId: 'one', label: 'Read the draft' },
			},
		],
	} );
	renderApp( { connector, path: '/sessions/chat' } );
	const steps = await screen.findByRole( 'button', { name: /1 step$/ } );
	const follows = ( node: HTMLElement, other: HTMLElement ) =>
		!! ( other.compareDocumentPosition( node ) & Node.DOCUMENT_POSITION_FOLLOWING );
	expect( follows( steps, screen.getByText( 'Draft ready.' ) ) ).toBe( true );
	expect( follows( screen.getByText( 'Review the draft' ), steps ) ).toBe( true );
} );

it( 'offers no switch in a chat with the site’s only agent', async () => {
	const connector = connectorWithAgents( [ { id: 'editor', name: 'Editor' } ] );
	renderApp( { connector, path: '/sessions/chat' } );
	const picker = await screen.findByRole( 'button', { name: 'Agent' } );
	await waitFor( () => expect( picker ).toHaveTextContent( 'Editor' ) );
	expect( await screen.findByText( 'Draft ready.' ) ).toBeVisible();
	expect( picker ).toBeDisabled();
} );

it( 'chats with a live site’s bots by mention in multiplayer mode, on a site the user can’t change', async () => {
	const connector = connectorWithAgents( [ { id: 'editor', name: 'Editor' } ], {
		syncSupport: 'missing-permissions',
	} );
	const path = `/sites/${ siteId }/new`;
	const view = renderApp( { connector, path } );
	await waitFor( () => expect( connector.listAccountSites ).toHaveBeenCalled() );
	await waitFor( () => expect( view.history.location.pathname ).not.toBe( path ) );
	expect( screen.queryByText( 'Live site' ) ).not.toBeInTheDocument();
	view.unmount();

	connector.state.preferences.multiplayer = true;
	connector.listConversationAgents.mockResolvedValue( [
		{ id: 'editor', name: 'Editor' },
		{ id: 'ledger', name: 'Ledger' },
	] );
	renderApp( { connector, path } );
	setComposerText( await screen.findByRole( 'combobox', COMPOSER ), '@' );
	expect( await screen.findByRole( 'option', { name: /Ledger/ } ) ).toBeVisible();
	expect( screen.getByRole( 'option', { name: /Editor/ } ) ).toBeVisible();
	// The site picks who answers, and on which model.
	expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'Model' } ) ).not.toBeInTheDocument();
} );

it( 'offers a running local site’s agents, starting with Studio, and records the one picked', async () => {
	const connector = localConnector( true, async () => [ { id: 'editor', name: 'Editor' } ] );
	renderApp( { connector, path: '/sites/one/new' } );
	const picker = await screen.findByRole( 'button', { name: 'Agent' } );
	expect( picker ).toHaveTextContent( 'Studio' );
	expect( connector.getSiteAgents.mock.calls ).toEqual( [ [ 'one' ] ] );

	fireEvent.click( picker );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Editor' } ) );
	await waitFor( () => expect( picker ).toHaveTextContent( 'Editor' ) );
	setComposerText( screen.getByRole( 'combobox', COMPOSER ), 'Hello' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );

	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	const [ { summary } ] = connector.state.sessions;
	expect( ( await connector.getSession( summary.id ) ).entries ).toContainEqual(
		expect.objectContaining( {
			customType: 'studio.site_agent',
			data: { siteId: 'one', agentId: 'editor' },
		} )
	);
} );

it.each( [
	[ 'has none', async () => [] ],
	[
		'can’t be asked',
		async () => {
			throw new Error( 'WP-CLI failed' );
		},
	],
] )( 'shows no agent picker on a local site that %s', async ( _, getSiteAgents ) => {
	const connector = localConnector( true, getSiteAgents );
	renderApp( { connector, path: '/sites/one/new' } );
	await waitFor( () => expect( connector.getSiteAgents ).toHaveBeenCalled() );
	expect( await screen.findByRole( 'combobox', COMPOSER ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();
	expect( screen.queryByText( 'WP-CLI failed' ) ).not.toBeInTheDocument();
} );

it( 'starts a local site’s chat without an agent or model picker in multiplayer mode', async () => {
	const connector = localConnector( true, async () => [ { id: 'editor', name: 'Editor' } ], {
		multiplayer: true,
	} );
	renderApp( { connector, path: '/sites/one/new' } );
	const input = await screen.findByRole( 'combobox', COMPOSER );
	await waitFor( () => expect( connector.getOrganizationBots ).toHaveBeenCalled() );
	expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();
	// Each bot's settings say what it runs on, WordPress Studio's own agent's too when it's alone.
	expect( screen.queryByRole( 'button', { name: 'Model' } ) ).not.toBeInTheDocument();
	setComposerText( input, '/' );
	expect( await screen.findAllByRole( 'option' ) ).not.toHaveLength( 0 );
	expect( screen.queryByRole( 'option', { name: /^\/?model/i } ) ).not.toBeInTheDocument();
	setComposerText( input, 'Hello' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	expect( connector.setSessionSiteAgent ).not.toHaveBeenCalled();
} );

it( 'asks a local site for its agents again each time it starts', async () => {
	const connector = localConnector( false, async () => [ { id: 'editor', name: 'Editor' } ] );
	renderApp( { connector, path: '/sites/one/new' } );
	expect( await screen.findByRole( 'combobox', COMPOSER ) ).toBeVisible();
	expect( connector.getSiteAgents ).not.toHaveBeenCalled();
	await act( () => connector.startSite( 'one' ) );
	expect( await screen.findByRole( 'button', { name: 'Agent' } ) ).toBeVisible();
	await act( () => connector.stopSite( 'one' ) );
	await act( () => connector.startSite( 'one' ) );
	await waitFor( () => expect( connector.getSiteAgents ).toHaveBeenCalledTimes( 2 ) );
} );

it( 'asks a running local site for its agents again when multiplayer mode is turned on', async () => {
	const connector = localConnector( true, async () => [ { id: 'editor', name: 'Editor' } ], {
		experimentalFeatures: { multiplayer: false },
	} );
	const { user } = renderApp( { connector, path: '/sites/one/new?settings=general' } );
	await waitFor( () => expect( connector.getSiteAgents ).toHaveBeenCalledOnce() );
	await user.click( await screen.findByRole( 'switch', { name: 'Multiplayer mode' } ) );
	await waitFor( () => expect( connector.getSiteAgents ).toHaveBeenCalledTimes( 2 ) );
} );

it( 'asks to start a stopped local site before its agent can answer', async () => {
	const connector = localConnector( false, async () => [ { id: 'editor', name: 'Editor' } ] );
	const { id } = await connector.createSession( 'one' );
	await connector.setSessionSiteAgent( id, { agentId: 'editor' } );
	await connector.setUserPreferences( { autoStartSiteOnChat: false } );
	renderApp( { connector, path: `/sessions/${ id }` } );
	expect( await screen.findByText( 'Start the site to chat with its agent.' ) ).toBeVisible();
	expect( connector.getSiteAgents ).not.toHaveBeenCalled();
} );

function localConnector(
	running: boolean,
	getSiteAgents: () => Promise< SiteAgent[] >,
	preferences?: Partial< UserPreferences >
) {
	const sites = [
		makeSite( { id: 'one', path: '/sites/one', running } ),
		makeSite( { id: 'two', path: '/sites/two', running: true } ),
	];
	return createFakeConnector( { user: TEST_USER, sites, preferences }, { getSiteAgents } );
}

function connectorWithAgents( agents: SiteAgent[], overrides: Partial< SyncSite > = {} ) {
	const timestamp = '2026-06-05T12:00:00.000Z';
	const entries: SessionEntry[] = [
		{
			type: 'custom',
			id: 'selection',
			parentId: null,
			timestamp,
			customType: 'studio.site_agent',
			data: { siteId, agentId: 'editor' },
		},
		promptEntry( 'Write a draft' ),
		siteAgentReply( 'Draft ready.', 'editor' ),
		turnClosedEntry( 'success' ),
		promptEntry( 'Review the draft' ),
		siteAgentReply( 'Looks good.', 'retired-agent' ),
		turnClosedEntry( 'success' ),
	];
	return createFakeConnector(
		{
			user: TEST_USER,
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: siteId } ), entries } ],
		},
		{
			listAccountSites: async ( provider ) =>
				provider !== 'wpcom'
					? []
					: [
							{
								id: 123,
								name: 'Live site',
								url: 'https://example.test',
								inSidebar: true,
								localSiteId: '',
								isStaging: false,
								isPressable: false,
								lastPullTimestamp: null,
								lastPushTimestamp: null,
								syncSupport: 'syncable',
								hostingFeatures: true,
								agents,
								...overrides,
							},
					  ],
		}
	);
}

function siteAgentReply( text: string, agent: string ): SessionEntry {
	const entry = assistantTextEntry( text );
	if ( entry.type !== 'message' ) throw new Error( 'Expected a message entry' );
	const message = { ...entry.message, provider: 'a2a', agent };
	return { ...entry, message };
}
