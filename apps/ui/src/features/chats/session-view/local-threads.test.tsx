import { act, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { promptEntry, turnClosedEntry } from '@/test/session-entries';

it( 'replies from the channel without navigating, restores a failed draft, and opens the thread row', async () => {
	const site = makeSite( { id: 'site', running: true } );
	const original = { ...promptEntry( 'A message in #General' ), id: 'original' };
	const source = makeSession( { id: 'source', isChannelMain: true, ownerSiteId: site.id } );
	const author = { type: 'person', id: 'user' } as const;
	let fail = true;
	const connector = createFakeConnector(
		{
			sites: [ site ],
			preferences: { multiplayer: true },
			sessions: [ { summary: source, entries: [ original, turnClosedEntry( 'success' ) ] } ],
		},
		{
			continueSession: async ( _session, prompt ) => {
				if ( fail ) throw new Error( 'Could not save' );
				connector.state.sessions.push( {
					summary: makeSession( {
						id: 'thread',
						ownerSiteId: site.id,
						firstPrompt: prompt,
						threadOrigin: {
							sessionId: source.id,
							entryId: original.id,
							author,
							text: 'A message in #General',
						},
						threadActivity: { participants: [ author ], replyCount: 1 },
					} ),
					entries: [ promptEntry( prompt ), turnClosedEntry( 'success' ) ],
				} );
				return { runId: 'run', sessionId: 'thread' };
			},
		}
	);
	const { user, history } = renderApp( { connector, path: '/sessions/source' } );
	const composer = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	act( () =>
		connector.emit( 'onAgentEvent', {
			sessionId: source.id,
			runId: 'main-running',
			event: { type: 'run.started', timestamp: new Date().toISOString() },
		} )
	);
	await user.click( screen.getByRole( 'button', { name: 'Message actions' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Reply in thread' } ) );
	expect( screen.getByText( 'Replying to You in a thread' ) ).toBeVisible();
	await user.type( composer, 'A thread reply' );
	await user.keyboard( '{Escape}' );
	expect( screen.queryByRole( 'button', { name: 'Cancel reply' } ) ).not.toBeInTheDocument();
	await user.click( screen.getByRole( 'button', { name: 'Reply in thread' } ) );
	await user.keyboard( '{Enter}' );
	await screen.findByText( 'Couldn’t send the thread reply' );
	await waitFor( () => expect( composer ).toHaveTextContent( 'A thread reply' ) );
	fail = false;
	await user.keyboard( '{Enter}' );
	const row = await screen.findByRole( 'link', { name: /A thread reply.*1 reply/ } );
	expect( history.location.pathname ).toBe( '/sessions/source' );
	expect( connector.state.sessions[ 0 ].entries ).toEqual( [
		original,
		turnClosedEntry( 'success' ),
	] );
	expect( connector.continueSession ).toHaveBeenLastCalledWith(
		'source',
		'A thread reply',
		expect.objectContaining( { threadEntryId: original.id } )
	);
	await user.click( row );
	const transcript = ( await screen.findByText( 'A message in #General' ) ).closest< HTMLElement >(
		'[data-chat-transcript]'
	)!;
	const chat = within( transcript );
	const origin = chat.getByRole( 'group', { name: 'You' } );
	expect( within( origin ).getByText( 'A message in #General' ) ).toBeVisible();
	expect( origin ).not.toHaveAttribute( 'data-peer' );
	expect( chat.queryByText( 'You' ) ).not.toBeInTheDocument();
	expect( chat.getByText( 'A thread reply' ) ).toBeVisible();
} );
