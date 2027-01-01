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

function open( approval: Partial< SiteApproval > = {}, beforeDecision?: () => Promise< void > ) {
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
		await beforeDecision?.();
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
	expect(
		screen.queryByRole( 'button', { name: 'More ways to approve' } )
	).not.toBeInTheDocument();
	await user.click( screen.getByRole( 'button', { name: 'Approve' } ) );
	expect( await screen.findByText( 'Approved: Edit “Spring menu”' ) ).toBeVisible();
	await waitFor( () => expect( screen.queryByText( 'Salad' ) ).not.toBeInTheDocument() );
	expect( connector.runSitesAction ).toHaveBeenCalledWith( 'ssh', 'resolveApproval', {
		site: server.id,
		approval: 'a1',
		decision: 'accepted',
	} );
} );

it( 'approves and saves the choice for this kind of change once', async () => {
	let finishDecision!: () => void;
	const pendingDecision = new Promise< void >( ( resolve ) => {
		finishDecision = resolve;
	} );
	const { connector, user } = open( { agent: 'helper', tool: 'edit_post' }, () => pendingDecision );
	const more = await screen.findByRole( 'button', { name: 'More ways to approve' } );
	await user.click( more );
	await user.click(
		await screen.findByRole( 'menuitem', { name: 'Always approve this kind of change' } )
	);
	await waitFor( () => expect( more ).toHaveAttribute( 'aria-disabled', 'true' ) );
	expect( screen.getByRole( 'button', { name: 'Approve' } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	expect( screen.getByRole( 'button', { name: 'Decline' } ) ).toBeDisabled();
	finishDecision();
	expect( await screen.findByText( 'Approved: Edit “Spring menu”' ) ).toBeVisible();
	expect(
		connector.runSitesAction.mock.calls.filter(
			( [ , action ] ) => action === 'resolveApproval' || action === 'setApprovalMode'
		)
	).toEqual( [
		[
			'ssh',
			'resolveApproval',
			{ site: server.id, approval: 'a1', decision: 'accepted', agent: 'helper', tool: 'edit_post' },
		],
	] );
} );

it( 'offers no decision to someone who can’t make it', async () => {
	open( { canApprove: false, canDecline: false, agent: 'helper', tool: 'edit_post' } );
	expect( await screen.findByText( 'Waiting for someone who can approve this.' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Approve' } ) ).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'More ways to approve' } )
	).not.toBeInTheDocument();
} );
