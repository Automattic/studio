import { WHATS_NEW_VERSION } from '@studio/common/constants';
import { act, screen, waitFor } from '@testing-library/react';
import { it, expect } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { WhatsNew } from './whats-new';

it.each( [ 'Done', 'Escape', 'Close' ] )( 'remembers the edition after %s', async ( action ) => {
	const connector = createFakeConnector( {
		tourProgress: { step: 'completed', whatsNewSeenVersion: WHATS_NEW_VERSION - 1 },
	} );
	const { user } = renderWithProviders( <WhatsNew Chat={ () => null } illustration={ null } />, {
		connector,
	} );
	await screen.findByRole( 'heading', { name: 'Edit your live site in chat' } );
	if ( action === 'Escape' ) await user.keyboard( '{Escape}' );
	else {
		if ( action === 'Done' ) {
			await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
			expect( screen.getByRole( 'heading', { name: 'Restore with checkpoints' } ) ).toBeVisible();
			const first = screen.getByRole( 'button', { name: 'Edit your live site in chat' } );
			await user.click( first );
			expect( first ).toHaveAttribute( 'aria-current', 'step' );
			expect(
				screen.getByRole( 'heading', { name: 'Edit your live site in chat' } )
			).toBeVisible();
			await user.click( screen.getByRole( 'button', { name: 'Find a domain in chat' } ) );
		}
		await user.click( screen.getByRole( 'button', { name: action } ) );
	}
	await waitFor( () =>
		expect( connector.state.tourProgress ).toEqual( {
			step: 'completed',
			whatsNewSeenVersion: WHATS_NEW_VERSION,
		} )
	);
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
} );

it( 'reopens the first highlight from Help without updating a seen edition', async () => {
	const connector = createFakeConnector();
	const { user } = renderWithProviders( <WhatsNew Chat={ () => null } illustration={ null } />, {
		connector,
	} );
	await waitFor( () => expect( connector.listenerCount( 'onShowWhatsNew' ) ).toBe( 1 ) );
	act( () => connector.emit( 'onShowWhatsNew' ) );
	await user.click( await screen.findByRole( 'button', { name: 'Next' } ) );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	act( () => connector.emit( 'onShowWhatsNew' ) );
	expect(
		await screen.findByRole( 'heading', { name: 'Edit your live site in chat' } )
	).toBeVisible();
	expect( connector.updateTourProgress ).not.toHaveBeenCalled();
} );
