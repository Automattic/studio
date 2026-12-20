import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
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
		{
			type: 'custom',
			id: 'reply',
			parentId: 'selection',
			timestamp,
			customType: 'studio.site_conversation_message',
			data: { role: 'assistant', content: 'Draft ready.', agent: 'editor' },
		},
		{
			type: 'custom',
			id: 'old-reply',
			parentId: 'reply',
			timestamp,
			customType: 'studio.site_conversation_message',
			data: { role: 'assistant', content: 'Looks good.', agent: 'retired-agent' },
		},
	];
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: siteId } ), entries } ],
		},
		{
			capabilities: { siteConversations: true },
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
