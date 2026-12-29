import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SharedDocumentsGroup } from './shared-documents-group';

const handbook = {
	id: 1,
	title: 'Handbook',
	content: '# Original\n\nUse short sentences.',
	changed: 'original',
	modified: '2026-11-20 12:00:00',
	changedBy: 'Copy editor',
};

it( 'searches by title, opens a document with its last editor, and saves Markdown', async () => {
	const connector = createFakeConnector( {
		sharedDocuments: [
			{ ...handbook },
			...Array.from( { length: 5 }, ( _, i ) => ( {
				...handbook,
				id: i + 2,
				title: `Notes ${ i }`,
			} ) ),
		],
	} );
	renderWithProviders( <SharedDocumentsGroup />, { connector } );
	fireEvent.change( await screen.findByRole( 'searchbox', { name: 'Search documents' } ), {
		target: { value: 'Handbook' },
	} );
	expect( screen.queryByRole( 'button', { name: 'Open Notes 0' } ) ).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'button', { name: 'Open Handbook' } ) );
	const text = await screen.findByRole( 'textbox', { name: 'Text (Markdown)' } );
	expect( text ).toHaveValue( handbook.content );
	expect( screen.getByText( /Last changed .* by Copy editor/ ) ).toBeVisible();
	const content = '# Revised\n\n- Use short sentences.\n- Be specific.';
	fireEvent.change( text, { target: { value: content } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'textbox', { name: 'Text (Markdown)' } ) ).not.toBeInTheDocument()
	);
	fireEvent.click( screen.getByRole( 'button', { name: 'Open Handbook' } ) );
	expect( await screen.findByRole( 'textbox', { name: 'Text (Markdown)' } ) ).toHaveValue(
		content
	);
	expect( screen.getByText( /Last changed .* by the user/ ) ).toBeVisible();
} );

it( 'adds a document and deletes it only after confirmation', async () => {
	renderWithProviders( <SharedDocumentsGroup /> );
	const add = await screen.findByRole( 'button', { name: 'Add document' } );
	await waitFor( () => expect( add ).toBeEnabled() );
	fireEvent.click( add );
	const form = within( await screen.findByRole( 'dialog', { name: 'Add document' } ) );
	fireEvent.change( form.getByRole( 'textbox', { name: 'Title' } ), {
		target: { value: 'Decisions' },
	} );
	fireEvent.change( form.getByRole( 'textbox', { name: 'Text (Markdown)' } ), {
		target: { value: '# Decisions' },
	} );
	fireEvent.click( form.getByRole( 'button', { name: 'Add document' } ) );
	await screen.findByRole( 'button', { name: 'Open Decisions' } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Actions for Decisions' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
	const confirmation = within(
		await screen.findByRole( 'alertdialog', { name: 'Delete Decisions?' } )
	);
	fireEvent.click( confirmation.getByRole( 'button', { name: 'Cancel' } ) );
	expect( screen.getByRole( 'button', { name: 'Open Decisions' } ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'button', { name: 'Actions for Decisions' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
	fireEvent.click(
		within( await screen.findByRole( 'alertdialog', { name: 'Delete Decisions?' } ) ).getByRole(
			'button',
			{ name: 'Delete' }
		)
	);
	await waitFor( () =>
		expect( screen.queryByRole( 'button', { name: 'Open Decisions' } ) ).not.toBeInTheDocument()
	);
} );

it( 'keeps the draft during a conflict and asks before discarding it', async () => {
	const connector = createFakeConnector( { sharedDocuments: [ { ...handbook } ] } );
	renderWithProviders( <SharedDocumentsGroup />, { connector } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Open Handbook' } ) );
	const text = await screen.findByRole( 'textbox', { name: 'Text (Markdown)' } );
	fireEvent.change( text, { target: { value: 'My draft' } } );
	Object.assign( connector.state.sharedDocuments[ 0 ], {
		changed: 'new-version',
		content: 'Bot edit',
	} );
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'This document changed while you were editing it.'
	);
	expect( text ).toHaveValue( 'My draft' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
	const discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	fireEvent.click( discard.getByRole( 'button', { name: 'Discard changes' } ) );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Open Handbook' } ) );
	expect( await screen.findByRole( 'textbox', { name: 'Text (Markdown)' } ) ).toHaveValue(
		'Bot edit'
	);
} );
