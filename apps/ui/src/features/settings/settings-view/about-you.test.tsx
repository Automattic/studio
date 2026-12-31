import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { AboutYou } from './about-you';

it( 'shows what bots saved about the user and saves the user’s changes', async () => {
	const connector = createFakeConnector( {}, { getAboutYou: async () => 'Runs a bakery.' } );
	renderWithProviders( <AboutYou />, { connector } );
	const textbox = await screen.findByRole( 'textbox', { name: 'What your bots know about you' } );
	expect( textbox ).toHaveValue( 'Runs a bakery.' );
	fireEvent.change( textbox, { target: { value: 'Runs two bakeries.' } } );
	await waitFor(
		() => expect( connector.saveAboutYou ).toHaveBeenCalledExactlyOnceWith( 'Runs two bakeries.' ),
		{ timeout: 3000 }
	);
} );

it( 'can’t be edited before the bots are set up', async () => {
	const connector = createFakeConnector( {}, { getAboutYou: async () => null } );
	renderWithProviders( <AboutYou />, { connector } );
	expect( await screen.findByRole( 'textbox' ) ).toBeDisabled();
} );
