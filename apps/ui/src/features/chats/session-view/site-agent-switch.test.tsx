import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { setComposerText } from '@/test/composer-input';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';
import type { SiteAgent } from '@studio/providers';

const siteId = 'wpcom:123';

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

it( 'offers no switch in a chat with the site’s only agent', async () => {
	const connector = connectorWithAgents( [ { id: 'editor', name: 'Editor' } ] );
	renderApp( { connector, path: '/sessions/chat' } );
	const picker = await screen.findByRole( 'button', { name: 'Agent' } );
	await waitFor( () => expect( picker ).toHaveTextContent( 'Editor' ) );
	expect( await screen.findByText( 'Draft ready.' ) ).toBeVisible();
	expect( picker ).toBeDisabled();
} );

it( 'starts a chat on a local site with the bot picked for it', async () => {
	const connector = createFakeConnector(
		{ user: TEST_USER, sites: [ makeSite( { id: 'local', name: 'Shop' } ) ] },
		{ getSiteBots: async () => [ { id: 'ledger', name: 'Ledger' } ] }
	);
	renderApp( { connector, path: '/sites/local/new' } );
	const picker = await screen.findByRole( 'button', { name: 'Agent' } );
	expect( picker ).toHaveTextContent( 'Studio' );
	fireEvent.click( picker );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Ledger' } ) );
	await waitFor( () => expect( picker ).toHaveTextContent( 'Ledger' ) );

	setComposerText( await screen.findByRole( 'combobox' ), 'Who pays on the 9th?' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () =>
		expect( connector.setSessionSiteAgent ).toHaveBeenCalledWith( expect.any( String ), {
			agentId: 'ledger',
		} )
	);
} );

function connectorWithAgents( agents: SiteAgent[] ) {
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
			listAccountSites: async () => [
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
