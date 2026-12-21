import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, TEST_USER } from '@/test/fake-connector';
import { setComposerText } from '@/test/composer-input';
import { renderApp } from '@/test/render';
import type { SiteConversation } from '@/data/core';

const siteId = 'wpcom:123';
const contextId = 'shared-context';

function setup( outcome: 'replies' | 'queued' | 'silent' ) {
	const queued = outcome === 'queued';
	let messages: SiteConversation[ 'messages' ] = [];
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			sessions: [
				{
					summary: makeSession( {
						id: 'chat',
						ownerSiteId: siteId,
						siteAgentContextId: contextId,
					} ),
					entries: [
						{
							type: 'custom',
							id: 'selection',
							parentId: null,
							timestamp: '2026-06-05T12:00:00.000Z',
							customType: 'studio.site_agent',
							data: { siteId, agentId: 'editor' },
						},
					],
				},
			],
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
			listSiteConversationMembers: async () => ( {
				writable: true,
				members: [ { member: 'agent:editor', policy: 'always' } ],
			} ),
			updateSiteConversationMember: async () => false,
			getSiteConversation: async () => ( { id: contextId, messages } ),
			sendSiteConversationMessage: async ( _, __, { text } ) => {
				messages = [ { id: 'sent', role: 'user', content: text } ];
				if ( outcome === 'replies' ) {
					messages.push(
						{ id: 'first', role: 'assistant', content: 'Draft ready.', agent: 'editor' },
						{ id: 'second', role: 'assistant', content: 'Looks good.', agent: 'reviewer' }
					);
				}
				return {
					contextId,
					queued,
					pending: queued,
					responders:
						outcome === 'replies' ? [ { agent_slug: 'editor' }, { agent_slug: 'reviewer' } ] : [],
				};
			},
		}
	);
	const { user } = renderApp( { connector, path: '/sessions/chat' } );
	return {
		connector,
		user,
		reply: () => {
			messages = [
				...messages,
				{ id: 'reply', role: 'assistant', content: 'The queued reply.', agent: 'editor' },
			];
		},
	};
}

it( 'sends a structured mention and attributes two replies in the same chat', async () => {
	const { connector, user } = setup( 'replies' );
	fireEvent.click( await screen.findByText( 'Members' ) );
	const policy = screen.getByRole( 'combobox', { name: 'Response policy for Editor' } );
	expect( policy ).toHaveTextContent( 'Always' );
	await user.click( policy );
	await user.click( await screen.findByRole( 'option', { name: 'Never' } ) );
	expect( connector.updateSiteConversationMember ).toHaveBeenCalledWith(
		siteId,
		contextId,
		'agent:editor',
		'never'
	);
	await waitFor( () => expect( policy ).not.toBeInTheDocument() );
	const input = screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
	setComposerText( input, 'Please check this @Rev' );
	fireEvent.click( await screen.findByRole( 'option', { name: 'Reviewer' } ) );
	expect( screen.getByText( '@Reviewer' ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	expect( await screen.findByText( 'Draft ready.' ) ).toBeVisible();
	expect( screen.getByText( 'Looks good.' ) ).toBeVisible();
	expect( screen.getByText( 'Editor', { selector: 'div' } ) ).toBeVisible();
	expect( screen.getByText( 'Reviewer', { selector: 'div' } ) ).toBeVisible();
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledWith(
		siteId,
		contextId,
		expect.objectContaining( {
			text: 'Please check this @Reviewer',
			mentions: [ { type: 'agent', id: 'reviewer' } ],
		} )
	);
} );

it( 'marks an accepted user message queued until a reply arrives', async () => {
	const { reply } = setup( 'queued' );
	await screen.findByText( 'Members' );
	setComposerText(
		screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ),
		'One more thing'
	);
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	expect( await screen.findByText( 'Queued' ) ).toBeVisible();
	expect( screen.getByText( 'One more thing' ) ).toBeVisible();
	expect( screen.queryByText( 'Waiting for a reply…' ) ).not.toBeInTheDocument();
	reply();
	expect( await screen.findByText( 'The queued reply.', {}, { timeout: 4000 } ) ).toBeVisible();
	expect( screen.queryByText( 'Queued' ) ).not.toBeInTheDocument();
} );

it( 'shows a message as sent when no agents respond', async () => {
	setup( 'silent' );
	await screen.findByText( 'Members' );
	setComposerText(
		screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ),
		'For reference'
	);
	const send = screen.getByRole( 'button', { name: 'Send message' } );
	fireEvent.click( send );
	expect( await screen.findByText( 'For reference' ) ).toBeVisible();
	expect( screen.queryByText( 'Queued' ) ).not.toBeInTheDocument();
	expect( screen.queryByText( 'Waiting for a reply…' ) ).not.toBeInTheDocument();
} );
