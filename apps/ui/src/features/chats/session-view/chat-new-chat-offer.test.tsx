import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

it( 'starts the offered chat on the new site with the agent’s first message', async () => {
	const prompt = 'Build a one-page site for my bakery, warm and hand-drawn.';
	const offer = {
		type: 'custom',
		id: 'offer',
		parentId: null,
		timestamp: '2026-06-05T12:00:02.000Z',
		customType: 'studio.chat_artifact',
		data: {
			version: 1,
			id: 'artifact-1',
			widgets: [
				{
					type: 'new-chat-offer',
					widgetProps: { siteId: 'bakery', siteName: 'Bakery', prompt },
				},
			],
		},
	} as SessionEntry;
	const connector = createFakeConnector( {
		sites: [
			makeSite( { id: 'one', name: 'One', path: '/sites/one' } ),
			makeSite( { id: 'bakery', name: 'Bakery', path: '/sites/bakery' } ),
		],
		sessions: [
			{
				summary: makeSession( { id: 'chat-one', ownerSiteId: 'one', ownerSitePath: '/sites/one' } ),
				entries: [
					promptEntry( 'Make me a separate site for my bakery' ),
					offer,
					assistantTextEntry( 'I created “Bakery”. Continue there with the button.' ),
					turnClosedEntry( 'success' ),
				],
			},
		],
	} );
	renderApp( { connector, path: '/sessions/chat-one' } );

	expect(
		await screen.findByRole( 'group', { name: 'Continue on “Bakery” in a new chat' } )
	).toHaveTextContent( prompt );
	fireEvent.click( screen.getByRole( 'button', { name: 'Start chat' } ) );

	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			expect.not.stringMatching( /^chat-one$/ ),
			prompt,
			expect.anything()
		)
	);
	expect( connector.createSession ).toHaveBeenCalledWith( 'bakery' );
} );
