import { act, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

function setup( path = '/workspace/knowledge' ) {
	const details = {
		content: 'Notes',
		changed: 'original',
		modified: '2026-11-20 12:00:00',
		changedBy: 'Copy editor',
	};
	const connector = createFakeConnector( {
		preferences: { multiplayer: true },
		knowledgePages: [
			{ ...details, id: 1, parent: 0, title: 'Clients' },
			{ ...details, id: 2, parent: 1, title: 'Acme' },
			{ ...details, id: 3, parent: 2, title: 'Pricing', content: '**Annual plans**' },
			{ ...details, id: 4, parent: 0, title: 'Style' },
		],
	} );
	return renderApp( { connector, path } );
}

it( 'opens Knowledge from the sidebar, searches through nested pages, and follows workspace history', async () => {
	const { user, history } = setup( '/workspace/sites' );
	await screen.findByRole( 'heading', { name: 'Sites' } );
	const entry = await screen.findByRole( 'button', { name: 'Knowledge' } );
	entry.focus();
	expect( entry ).toHaveFocus();
	await user.keyboard( '{Enter}' );
	const knowledge = within( await screen.findByRole( 'region', { name: 'Knowledge' } ) );
	expect(
		screen
			.getAllByRole( 'button', { name: 'Knowledge', hidden: true } )
			.some( ( button ) => button.getAttribute( 'aria-current' ) === 'page' )
	).toBe( true );
	const expand = await knowledge.findByRole( 'button', { name: 'Expand Clients' } );
	expect( knowledge.queryByRole( 'button', { name: 'Acme' } ) ).not.toBeInTheDocument();
	expand.focus();
	await user.keyboard( '{Enter}' );
	expect( knowledge.getByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
	const search = knowledge.getByRole( 'searchbox', { name: 'Search pages' } );
	await user.type( search, 'pricing' );
	expect( knowledge.getByRole( 'button', { name: 'Clients' } ) ).toBeVisible();
	expect( knowledge.getByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
	expect( knowledge.queryByRole( 'button', { name: 'Style' } ) ).not.toBeInTheDocument();
	await user.click( knowledge.getByRole( 'button', { name: 'Pricing' } ) );
	expect( await knowledge.findByRole( 'heading', { name: 'Pricing' } ) ).toBeVisible();
	expect( knowledge.getByText( 'Clients › Acme' ) ).toBeVisible();
	expect( knowledge.getByText( 'Annual plans' ).tagName ).toBe( 'STRONG' );
	expect( history.location.href ).toBe( '/workspace/knowledge?page=3' );
	await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( knowledge.queryByRole( 'heading', { name: 'Pricing' } ) ).not.toBeInTheDocument();
	await user.click( screen.getByRole( 'button', { name: 'Forward' } ) );
	expect( await knowledge.findByRole( 'heading', { name: 'Pricing' } ) ).toBeVisible();
} );

it( 'keeps unsaved edits when page navigation is canceled, and saves a new title and text', async () => {
	const { user, connector } = setup( '/workspace/knowledge?page=3' );
	await user.click( await screen.findByRole( 'button', { name: 'Edit' } ) );
	const text = screen.getByRole( 'textbox', { name: 'Text (Markdown)' } );
	await user.clear( text );
	await user.type( text, 'Draft notes' );
	await user.click( screen.getByRole( 'button', { name: 'Style' } ) );
	let discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( discard.getByRole( 'button', { name: 'Cancel' } ) );
	expect( text ).toHaveValue( 'Draft notes' );
	const title = screen.getByRole( 'textbox', { name: 'Title' } );
	await user.clear( title );
	await user.type( title, 'Rates' );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Rates' } ) ).toBeVisible();
	expect( screen.getByText( /Last changed .* by you/ ) ).toBeVisible();
	expect( connector.state.knowledgePages.find( ( page ) => page.id === 3 )?.content ).toBe(
		'Draft notes'
	);
	await user.click( screen.getByRole( 'button', { name: 'Edit' } ) );
	await user.type( screen.getByRole( 'textbox', { name: 'Title' } ), ' new' );
	await user.click( screen.getByRole( 'button', { name: 'Style' } ) );
	discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( discard.getByRole( 'button', { name: 'Discard changes' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Style' } ) ).toBeVisible();
} );

it( 'confirms deleting a branch and can keep its pages by moving them up', async () => {
	const { user, connector, history } = setup();
	await user.click( await screen.findByRole( 'button', { name: 'Actions for Clients' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
	const dialog = within( await screen.findByRole( 'alertdialog', { name: 'Delete Clients?' } ) );
	expect( dialog.getByText( /There are 2 pages inside/ ) ).toBeVisible();
	expect( dialog.getByRole( 'button', { name: 'Delete all' } ) ).toBeEnabled();
	await user.click( dialog.getByRole( 'button', { name: 'Keep pages inside' } ) );
	expect( await screen.findByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Clients' } ) ).not.toBeInTheDocument();
	expect( connector.state.knowledgePages.find( ( page ) => page.id === 2 )?.parent ).toBe( 0 );
	expect( connector.state.knowledgePages.find( ( page ) => page.id === 3 )?.parent ).toBe( 2 );
	act( () => history.push( '/workspace/knowledge?page=2' ) );
	expect( await screen.findByRole( 'heading', { name: 'Acme' } ) ).toBeVisible();
	expect( screen.getByText( 'Top level' ) ).toBeVisible();
} );
