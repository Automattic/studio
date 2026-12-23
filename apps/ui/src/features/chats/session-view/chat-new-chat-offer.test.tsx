import { act, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { composerText, setComposerText } from '@/test/composer-input';
import { deferred } from '@/test/deferred';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { mockNarrowWorkspace, renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

function setup( siteNames = [ 'Bakery' ] ) {
	const prompt = 'Build a one-page site for my bakery, warm and hand-drawn.';
	const sites = siteNames.map( ( name ) =>
		makeSite( { id: name.toLowerCase(), name, running: true } )
	);
	const offer = {
		type: 'custom',
		id: 'offer',
		parentId: null,
		timestamp: '2026-06-05T12:00:02.000Z',
		customType: 'studio.chat_artifact',
		data: {
			version: 1,
			id: 'artifact-1',
			widgets: sites.map( ( site ) => ( {
				type: 'new-chat-offer',
				widgetProps: { siteId: site.id, siteName: site.name, prompt },
			} ) ),
		},
	} as SessionEntry;
	const connector = createFakeConnector( {
		sites: [ makeSite( { id: 'one', name: 'One', path: '/sites/one' } ), ...sites ],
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
	return { ...renderApp( { connector, path: '/sessions/chat-one' } ), prompt };
}

it( 'starts the offered chat on the new site with the agent’s first message', async () => {
	const { connector, history, prompt, user } = setup();

	expect(
		await screen.findByRole( 'group', { name: 'Continue on “Bakery” in a new chat' } )
	).toHaveTextContent( prompt );
	await user.click( screen.getByRole( 'button', { name: 'Start chat' } ) );

	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			expect.not.stringMatching( /^chat-one$/ ),
			prompt,
			expect.anything()
		)
	);
	expect( connector.createSession ).toHaveBeenCalledWith( 'bakery' );
	await waitFor( () =>
		expect( history.location.pathname ).toBe(
			'/sessions/' + connector.continueSession.mock.calls[ 0 ][ 0 ]
		)
	);
} );

it.each( [ '/sites/one/new', '/sessions/chat-one' ] )(
	'keeps the composer focused on %s if the user resumes typing before the offered chat is ready',
	async ( path ) => {
		mockNarrowWorkspace();
		const { connector, history, user } = setup();
		const gate = deferred< void >();
		connector.setSessionProvider.mockReturnValueOnce( gate.promise );
		await user.click( await screen.findByRole( 'button', { name: 'Start chat' } ) );
		await waitFor( () => expect( connector.setSessionProvider ).toHaveBeenCalledOnce() );
		if ( path !== history.location.pathname ) await act( async () => history.push( path ) );
		const composer = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		composer.focus();
		setComposerText( composer, 'Working on this instead' );

		await act( async () => gate.resolve() );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( history.location.pathname ).toBe( path );
		expect( composer ).toHaveFocus();
		expect( composerText( composer ) ).toBe( 'Working on this instead' );
		await user.click( await screen.findByRole( 'button', { name: 'Open chat' } ) );
		await waitFor( () =>
			expect( history.location.pathname ).toBe(
				'/sessions/' + connector.continueSession.mock.calls[ 0 ][ 0 ]
			)
		);
		await waitFor( () => expect( composer ).not.toBeInTheDocument() );
		expect(
			await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } )
		).toBeVisible();
	}
);

it( 'identifies each site when two offered chats are ready in the background', async () => {
	const names = [ 'Bakery', 'Shop' ];
	const { connector, user, history } = setup( names );
	const gate = deferred< void >();
	connector.setSessionProvider.mockReturnValue( gate.promise );
	for ( const name of names ) {
		const offer = await screen.findByRole( 'group', {
			name: `Continue on “${ name }” in a new chat`,
		} );
		await user.click( within( offer ).getByRole( 'button', { name: 'Start chat' } ) );
	}
	await waitFor( () => expect( connector.setSessionProvider ).toHaveBeenCalledTimes( 2 ) );
	screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ).focus();
	await act( async () => gate.resolve() );
	for ( const name of names ) {
		const notice = await screen.findByRole( 'dialog', { name: `New chat ready for ${ name }` } );
		expect( within( notice ).getByRole( 'button', { name: 'Open chat' } ) ).toBeVisible();
	}
	expect( history.location.pathname ).toBe( '/sessions/chat-one' );
} );
