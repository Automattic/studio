import { clearComposerDrafts } from '@/features/composer';
import { composerText, setComposerText } from '@/test/composer-input';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import type { AgentRunEvent } from '@/data/core';

const PLACEHOLDER = 'Work with My site';
const SUGGESTION = 'Now do the footer';
const HINT = 'Press Tab to use the suggested message.';

beforeEach( () => {
	localStorage.clear();
	clearComposerDrafts();
} );

// A chat whose last run ended with a suggestion for the next message.
async function setup( preferences: { promptSuggestions?: boolean } = {} ) {
	const site = makeSite( { id: 'one', path: '/sites/one', running: true } );
	const summary = makeSession( {
		id: 'suggestion-chat',
		ownerSiteId: 'one',
		ownerSitePath: site.path,
		title: 'Header',
	} );
	const entries = [
		promptEntry( 'Restyle the header' ),
		assistantTextEntry( 'The header is restyled.' ),
		turnClosedEntry( 'success' ),
	];
	const connector = createFakeConnector( {
		sites: [ site ],
		sessions: [ { summary, entries } ],
		preferences,
	} );
	renderApp( { connector, path: '/sessions/suggestion-chat' } );
	await screen.findByText( 'The header is restyled.' );
	const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	const timestamp = new Date().toISOString();
	const emit = ( event: AgentRunEvent[ 'event' ] ) =>
		connector.emit( 'onAgentEvent', { sessionId: summary.id, runId: 'run', event } );
	act( () => {
		emit( { type: 'run.started', timestamp } );
		emit( { type: 'turn.completed', timestamp, status: 'success', sessionId: summary.id } );
		emit( { type: 'prompt.suggested', timestamp, text: SUGGESTION } );
		emit( { type: 'run.exited', timestamp, status: 'success', code: 0 } );
	} );
	return { input };
}

it( 'offers the suggested next message in the empty composer, and Tab makes it the draft', async () => {
	const { input } = await setup();

	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', SUGGESTION ) );
	expect( input ).toHaveAccessibleDescription( HINT );
	expect( screen.getByText( 'Tab' ) ).toBeInTheDocument();
	expect( composerText( input ) ).toBe( '' );

	fireEvent.keyDown( input, { key: 'Tab' } );

	await waitFor( () => expect( composerText( input ) ).toBe( SUGGESTION ) );
	// It was an offer for one message: an emptied draft doesn't bring it back.
	setComposerText( input, '' );
	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', PLACEHOLDER ) );
	expect( input ).not.toHaveAccessibleDescription( HINT );
} );

it( 'leaves Shift+Tab to move focus and hides the suggestion while a draft is typed', async () => {
	const { input } = await setup();
	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', SUGGESTION ) );

	expect( fireEvent.keyDown( input, { key: 'Tab', shiftKey: true } ) ).toBe( true );
	expect( composerText( input ) ).toBe( '' );

	setComposerText( input, 'Something else' );
	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', PLACEHOLDER ) );
	setComposerText( input, '' );
	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', SUGGESTION ) );
} );

it( 'drops the suggestion on Escape', async () => {
	const { input } = await setup();
	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', SUGGESTION ) );

	fireEvent.keyDown( input, { key: 'Escape' } );

	await waitFor( () => expect( input ).toHaveAttribute( 'aria-placeholder', PLACEHOLDER ) );
	fireEvent.keyDown( input, { key: 'Tab' } );
	expect( composerText( input ) ).toBe( '' );
} );

it( 'offers nothing when suggestions are turned off', async () => {
	const { input } = await setup( { promptSuggestions: false } );

	expect( input ).toHaveAttribute( 'aria-placeholder', PLACEHOLDER );
	fireEvent.keyDown( input, { key: 'Tab' } );
	expect( composerText( input ) ).toBe( '' );
} );
