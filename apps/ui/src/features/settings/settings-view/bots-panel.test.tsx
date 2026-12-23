import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { BotsPanel } from './bots-panel';
import type { OrganizationBot } from '@/data/core';

const type = ( label: string, value: string ) =>
	fireEvent.change( screen.getByLabelText( label ), { target: { value } } );
const click = ( name: string ) =>
	fireEvent.click( within( screen.getByRole( 'dialog' ) ).getByRole( 'button', { name } ) );

it( 'adds, changes and deletes a bot', async () => {
	let bots: OrganizationBot[] = [];
	const connector = createFakeConnector(
		{},
		{
			getOrganizationBots: async () => bots,
			saveOrganizationBot: async ( { id, name, job } ) => {
				bots = id
					? bots.map( ( bot ) => ( bot.id === id ? { id, name, job } : bot ) )
					: [ ...bots, { id: 'ledger', name, job } ];
				return bots;
			},
			deleteOrganizationBot: async ( id ) => ( bots = bots.filter( ( bot ) => bot.id !== id ) ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	const add = await screen.findByRole( 'button', { name: 'Add bot' } );
	await waitFor( () => expect( add ).toBeEnabled() );

	fireEvent.click( add );
	type( 'What should it do?', 'Track payments.' );
	type( 'Name', 'wordpress studio' );
	expect( screen.getByText( 'There’s already a bot with this name.' ) ).toBeVisible();
	type( 'Name', 'Ledger' );
	click( 'Add bot' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( screen.getByText( 'Track payments.' ) ).toBeVisible();

	const choose = async ( action: string ) => {
		fireEvent.click( screen.getByRole( 'button', { name: 'Actions for Ledger' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: action } ) );
	};
	await choose( 'Edit' );
	type( 'What should it do?', 'Send reminders.' );
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( screen.getByText( 'Send reminders.' ) ).toBeVisible();

	await choose( 'Delete' );
	fireEvent.click(
		within( await screen.findByRole( 'alertdialog' ) ).getByRole( 'button', { name: 'Delete' } )
	);
	await waitFor( () => expect( screen.queryByText( 'Send reminders.' ) ).not.toBeInTheDocument() );
} );
