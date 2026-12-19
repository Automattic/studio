import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import {
	promptEntry,
	assistantTextEntry,
	assistantToolCallEntry,
	toolResultEntry,
	turnClosedEntry,
} from '@/test/session-entries';

beforeEach( () => localStorage.clear() );
function setup( supported = true ) {
	const site = makeSite( { id: 'one', path: '/sites/one', running: true } );
	const first = assistantTextEntry( 'Good food. Familiar faces.' );
	const entries = [
		promptEntry( 'Keep the language casual.' ),
		assistantToolCallEntry( 'Read', { path: 'brief.md' } ),
		toolResultEntry( 'Use a casual headline.' ),
		first,
		turnClosedEntry( 'success' ),
		promptEntry( 'A later change' ),
		assistantTextEntry( 'The later response' ),
		{ ...turnClosedEntry( 'success' ), id: 'later-closed' },
	];
	const summary = makeSession( {
		id: 'source',
		title: 'A warmer welcome',
		ownerSiteId: site.id,
		ownerSitePath: site.path,
	} );
	const connector = createFakeConnector(
		{ sites: [ site ], sessions: [ { summary, entries } ] },
		supported ? {} : { branchSession: undefined }
	);
	const rendered = renderApp( { connector, path: '/sessions/source' } );
	return { ...rendered, connector, first, entries };
}
it( 'branches through a completed response and links back to the original chat', async () => {
	const { user, connector, first, entries } = setup();
	await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	expect( await screen.findByText( 'Good food. Familiar faces.' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Worked' } ) ).toHaveAttribute(
		'aria-expanded',
		'false'
	);
	await user.click( screen.getAllByRole( 'button', { name: 'Message actions' } )[ 0 ] );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Branch in new chat' } ) );
	await waitFor( () =>
		expect( connector.branchSession ).toHaveBeenCalledWith( 'source', first.id )
	);
	const link = await screen.findByRole( 'link', { name: 'A warmer welcome' } );
	expect( link ).toHaveAttribute( 'href', '/sessions/source' );
	expect( screen.queryByText( 'The later response' ) ).not.toBeInTheDocument();
	expect( connector.state.sessions.find( ( s ) => s.summary.id === 'source' )?.entries ).toEqual(
		entries
	);
	await user.click( link );
	await screen.findByText( 'The later response' );
	expect( screen.getByRole( 'button', { name: 'Worked' } ) ).toHaveAttribute(
		'aria-expanded',
		'false'
	);
	expect( document.querySelector( '[data-highlighted]' ) ).not.toBeInTheDocument();
} );
it( 'keeps Copy directly available on a host that does not support branching', async () => {
	const { user, connector } = setup( false );
	await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	expect( screen.queryByRole( 'button', { name: 'Message actions' } ) ).not.toBeInTheDocument();
	const response = screen
		.getByText( 'Good food. Familiar faces.' )
		.closest< HTMLElement >( '[data-message-id]' )!;
	await user.click( within( response ).getByRole( 'button', { name: 'Copy message' } ) );
	expect( connector.copyText ).toHaveBeenCalledWith( 'Good food. Familiar faces.' );
} );
