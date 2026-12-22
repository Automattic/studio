import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { composerText, setComposerText } from '@/test/composer-input';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';

it( 'mentions a local site’s bot and credits its replies to it', async () => {
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			sites: [ makeSite( { id: 'local', name: 'Shop' } ) ],
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: 'local' } ),
					entries: [
						promptEntry( '@[Ledger](bot:ledger) who pays on the 9th?' ),
						assistantTextEntry( 'Blue Heron.' ),
						turnClosedEntry( 'success' ),
						promptEntry( 'Thanks' ),
						assistantTextEntry( 'Any time.' ),
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{ getSiteBots: async () => [ { id: 'ledger', name: 'Ledger' } ] }
	);
	renderApp( { connector, path: '/sessions/chat' } );
	expect( await screen.findByText( '@Ledger who pays on the 9th?' ) ).toBeVisible();
	expect( screen.getAllByText( 'Ledger' ) ).toHaveLength( 1 );
	expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();

	const input = await screen.findByRole( 'combobox' );
	await waitFor( () => expect( connector.getSiteBots ).toHaveBeenCalled() );
	setComposerText( input, '@led' );
	fireEvent.click( await screen.findByRole( 'option', { name: /Ledger/ } ) );
	expect( composerText( input ) ).toBe( '@[Ledger](bot:ledger) ' );
} );
