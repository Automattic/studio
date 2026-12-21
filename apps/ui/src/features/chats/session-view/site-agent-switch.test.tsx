import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

it( 'switches agents in an existing site chat and restores the saved selection on reopen', async () => {
	const siteId = 'wpcom:123';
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
	const connector = createFakeConnector(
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
					agents: [
						{ id: 'editor', name: 'Editor' },
						{ id: 'reviewer', name: 'Reviewer' },
					],
				},
			],
		}
	);
	const path = '/sessions/chat';
	const view = renderApp( { connector, path } );
	const picker = await screen.findByRole( 'button', { name: 'Agent' } );
	expect( picker ).toBeEnabled();
	expect( picker ).toHaveTextContent( 'Editor' );
	fireEvent.click( picker );
	const menu = within( await screen.findByRole( 'menu', { name: 'Choose an agent' } ) );
	expect( menu.getByRole( 'menuitemradio', { name: 'Studio' } ) ).toBeInTheDocument();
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

	// Hand the chat back to Studio.
	const reopened = await screen.findByRole( 'button', { name: 'Agent' } );
	fireEvent.click( reopened );
	const reopenedMenu = within( await screen.findByRole( 'menu', { name: 'Choose an agent' } ) );
	fireEvent.click( reopenedMenu.getByRole( 'menuitemradio', { name: 'Studio' } ) );
	await waitFor( () => expect( reopened ).toHaveTextContent( 'Studio' ) );
	expect( connector.setSessionSiteAgent ).toHaveBeenLastCalledWith( 'chat', { studio: true } );
} );

function siteAgentReply( text: string, agent: string ): SessionEntry {
	const entry = assistantTextEntry( text );
	if ( entry.type !== 'message' ) throw new Error( 'Expected a message entry' );
	const message = { ...entry.message, provider: 'a2a', agent };
	return { ...entry, message };
}
