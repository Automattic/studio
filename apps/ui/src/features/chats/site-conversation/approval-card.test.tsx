import { screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SiteConversation } from '@/data/core';
import type { SiteApproval } from '@studio/providers';

const server = {
	id: 'deploy@acme.test:/srv/www',
	name: 'Acme',
	url: 'https://acme.test',
	contentDir: '/srv/www/wp-content',
	agents: [ { id: 'helper', name: 'Helper' } ],
};

function open( approval: Partial< SiteApproval > = {} ) {
	let approvals: SiteApproval[] = [
		{
			id: 'a1',
			summary: 'Edit “Spring menu”',
			changes: [ { before: 'Soup', after: 'Salad' } ],
			canApprove: true,
			canDecline: true,
			...approval,
		},
	];
	const conversation: SiteConversation = { id: 'c1', messages: [] };
	const connector = createFakeConnector(
		{ preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ server ] : [] ) as never,
			listSiteConversations: async () => [],
			getSiteConversation: async () => structuredClone( conversation ),
		}
	);
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' ) return null;
		if ( action === 'approvals' ) return approvals;
		if ( action !== 'resolveApproval' ) return { members: [], canUpdate: false };
		approvals = [];
		conversation.messages = [
			{ id: 'm1', role: 'user', author: 'Dana', text: 'Approved: Edit “Spring menu”' },
		];
		return { success: true };
	} );
	const path = `/sites/ssh:${ encodeURIComponent( server.id ) }/conversations/c1`;
	return renderApp( { connector, path } );
}

it( 'shows what a bot asks to change and sends the decision', async () => {
	const { connector, user } = open();
	expect( await screen.findByText( 'Soup' ) ).toBeVisible();
	expect( screen.getByText( 'Salad' ) ).toBeVisible();
	await user.click( screen.getByRole( 'button', { name: 'Approve' } ) );
	expect( await screen.findByText( 'Approved: Edit “Spring menu”' ) ).toBeVisible();
	await waitFor( () => expect( screen.queryByText( 'Salad' ) ).not.toBeInTheDocument() );
	expect( connector.runSitesAction ).toHaveBeenCalledWith( 'ssh', 'resolveApproval', {
		site: server.id,
		approval: 'a1',
		decision: 'accepted',
	} );
} );

it( 'offers no decision to someone who can’t make it', async () => {
	open( { canApprove: false, canDecline: false } );
	expect( await screen.findByText( 'Waiting for someone who can approve this.' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Approve' } ) ).not.toBeInTheDocument();
} );
