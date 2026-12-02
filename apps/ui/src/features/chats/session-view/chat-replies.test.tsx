import { composerText, setComposerText } from '@/test/composer-input';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import {
	promptEntry,
	assistantTextEntry,
	assistantToolCallEntry,
	toolResultEntry,
	turnClosedEntry,
	visualAnnotationsEntry,
} from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

beforeEach( () => localStorage.clear() );
async function setup( prompt = promptEntry( 'Help with the palette' ), messageReplies = true ) {
	const site = makeSite( { id: 'one', path: '/sites/one', running: true } );
	const entries = [
		prompt,
		assistantTextEntry( 'Use a coral palette for the header.' ),
		turnClosedEntry( 'success' ),
	];
	const summary = makeSession( {
		id: 'interactions-chat',
		ownerSiteId: 'one',
		ownerSitePath: site.path,
		title: 'Palette',
	} );
	const connector = createFakeConnector(
		{ sites: [ site ], sessions: [ { summary, entries } ] },
		{ capabilities: { messageReplies } }
	);
	renderApp( { connector, path: '/sessions/interactions-chat' } );
	await screen.findByText( 'Use a coral palette for the header.' );
	const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	return { connector, input, entries, summary };
}
it.each( [
	{ sender: 'user', messageIndex: 0, excerpt: 'Help with the palette' },
	{ sender: 'assistant', messageIndex: 1, excerpt: 'Use a coral palette for the header.' },
] )(
	'keeps a reply to a $sender message separate from the draft and sends its source reference',
	async ( { messageIndex, excerpt } ) => {
		const { connector, input, entries } = await setup();
		setComposerText( input, 'Make it a little warmer' );
		fireEvent.click( screen.getAllByRole( 'button', { name: 'Reply' } )[ messageIndex ] );
		expect( composerText( input ) ).toBe( 'Make it a little warmer' );
		expect(
			screen.getByRole( 'button', { name: 'Remove reply' } ).parentElement
		).toHaveTextContent( excerpt );
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove reply' } ) );
		expect( composerText( input ) ).toBe( 'Make it a little warmer' );
		expect( screen.queryByRole( 'button', { name: 'Remove reply' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getAllByRole( 'button', { name: 'Reply' } )[ messageIndex ] );
		expect(
			composerText( screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ) )
		).toBe( 'Make it a little warmer' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledWith(
				'interactions-chat',
				'Make it a little warmer',
				expect.objectContaining( {
					reply: {
						sessionId: 'interactions-chat',
						entryId: entries[ messageIndex ].id,
						excerpt,
					},
				} )
			)
		);
	}
);
it( 'opens the source from the composer reply chip while preserving the draft', async () => {
	const { input, entries } = await setup();
	setComposerText( input, 'Keep this draft' );
	fireEvent.click( screen.getAllByRole( 'button', { name: 'Reply' } )[ 0 ] );
	const chip = screen.getByRole( 'button', { name: 'Remove reply' } ).parentElement!;
	const link = within( chip ).getByRole( 'link', { name: 'Help with the palette' } );
	expect( link ).toHaveAttribute(
		'href',
		`/sessions/interactions-chat?message=${ encodeURIComponent( entries[ 0 ].id ) }`
	);
	fireEvent.click( link );
	await waitFor( () =>
		expect( document.querySelector( '[data-highlighted]' ) ).toHaveAttribute(
			'data-message-id',
			entries[ 0 ].id
		)
	);
	expect( composerText( input ) ).toBe( 'Keep this draft' );
	expect( screen.getByRole( 'button', { name: 'Remove reply' } ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'button', { name: 'Remove reply' } ) );
	expect( screen.queryByRole( 'link', { name: 'Help with the palette' } ) ).not.toBeInTheDocument();
	expect( composerText( input ) ).toBe( 'Keep this draft' );
} );

it( 'replies to an image-only message with its filename as context', async () => {
	const prompt = {
		...promptEntry( '' ),
		data: {
			source: 'prompt',
			text: '',
			attachments: [
				{
					kind: 'image',
					name: 'header.png',
					previewDataUrl: 'data:image/png;base64,eA==',
				},
			],
		},
	} as SessionEntry;
	const { connector, input } = await setup( prompt );
	fireEvent.click( screen.getAllByRole( 'button', { name: 'Reply' } )[ 0 ] );
	expect( screen.getByText( 'header.png' ) ).toBeVisible();
	setComposerText( input, 'Make this heading larger' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'interactions-chat',
			'Make this heading larger',
			expect.objectContaining( {
				reply: { sessionId: 'interactions-chat', entryId: prompt.id, excerpt: 'header.png' },
			} )
		)
	);
} );

it( 'returns to the annotation that was replied to', async () => {
	const original = visualAnnotationsEntry( [
		{ comment: 'First note' },
		{ comment: 'Second note' },
	] );
	const { connector, input } = await setup( original );
	const lastNote = screen.getByText( 'Second note' ).closest< HTMLElement >( '[data-message-id]' )!;
	fireEvent.click( within( lastNote ).getByRole( 'button', { name: 'Reply' } ) );
	setComposerText( input, 'Make this larger' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'interactions-chat',
			'Make this larger',
			expect.objectContaining( {
				reply: {
					sessionId: 'interactions-chat',
					entryId: `${ original.id }:annotation:1`,
					excerpt: 'Second note',
				},
			} )
		)
	);
	fireEvent.click( await screen.findByRole( 'link', { name: 'Second note' } ) );
	await waitFor( () =>
		expect( document.querySelector( '[data-highlighted]' ) ).toHaveTextContent( 'Second note' )
	);
} );

it( 'keeps both speakers’ messages copyable on hosts without reply support', async () => {
	const { connector } = await setup( promptEntry( 'Help with the palette' ), false );
	expect( screen.queryByRole( 'button', { name: 'Reply' } ) ).not.toBeInTheDocument();
	const buttons = screen.getAllByRole( 'button', { name: 'Copy message' } );
	expect( buttons ).toHaveLength( 2 );
	fireEvent.click( buttons[ 0 ] );
	await waitFor( () =>
		expect( connector.copyText ).toHaveBeenCalledWith( 'Help with the palette' )
	);
	fireEvent.click( buttons[ 1 ] );
	await waitFor( () =>
		expect( connector.copyText ).toHaveBeenCalledWith( 'Use a coral palette for the header.' )
	);
} );

it( 'jumps to the original message every time the same reply reference is clicked', async () => {
	const site = makeSite( { id: 'one', path: '/sites/one', running: true } );
	const original = promptEntry( 'Keep the language casual.' );
	const summary = makeSession( {
		id: 'reply-jump',
		ownerSiteId: site.id,
		ownerSitePath: site.path,
	} );
	const entries: SessionEntry[] = [
		original,
		assistantTextEntry( 'I will keep it conversational.' ),
		turnClosedEntry( 'success' ),
		{
			...promptEntry( 'Which part?' ),
			data: {
				source: 'prompt',
				text: 'Which part?',
				reply: {
					sessionId: summary.id,
					entryId: original.id,
					excerpt: 'Keep the language casual.',
				},
			},
		} as SessionEntry,
	];
	const connector = createFakeConnector( { sites: [ site ], sessions: [ { summary, entries } ] } );
	const { user } = renderApp( { connector, path: '/sessions/reply-jump' } );
	await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	const reference = await screen.findByRole( 'link', { name: 'Keep the language casual.' } );
	expect( reference ).toHaveAttribute(
		'href',
		`/sessions/${ summary.id }?message=${ encodeURIComponent( original.id ) }`
	);
	expect( screen.getByText( 'Which part?' ).closest( '[data-side="user"]' ) ).toHaveAttribute(
		'data-joined-above'
	);
	const target = document.querySelector< HTMLElement >( `[data-message-id="${ original.id }"]` )!;
	const jump = vi.spyOn( target, 'scrollIntoView' );
	for ( const count of [ 1, 2 ] ) {
		await user.click( reference );
		await waitFor( () => expect( jump ).toHaveBeenCalledTimes( count ) );
		expect( target ).toHaveAttribute( 'data-highlighted' );
		expect( target ).toHaveFocus();
	}
	jump.mockRestore();
} );

it( 'follows an earlier assistant message without expanding its tool details', async () => {
	const site = makeSite( { id: 'one', path: '/sites/one', running: true } );
	const original = assistantToolCallEntry(
		'Read',
		{ path: 'theme.json' },
		'I will check the existing palette.'
	);
	const summary = makeSession( {
		id: 'reply-to-work',
		ownerSiteId: site.id,
		ownerSitePath: site.path,
	} );
	const entries: SessionEntry[] = [
		promptEntry( 'Check the palette' ),
		original,
		toolResultEntry( 'red' ),
		assistantTextEntry( 'The palette uses red.' ),
		turnClosedEntry( 'success' ),
		{
			...promptEntry( 'Which palette?' ),
			data: {
				source: 'prompt',
				text: 'Which palette?',
				reply: {
					sessionId: summary.id,
					entryId: original.id,
					excerpt: 'I will check the existing palette.',
				},
			},
		} as SessionEntry,
	];
	const connector = createFakeConnector( { sites: [ site ], sessions: [ { summary, entries } ] } );
	const { user } = renderApp( { connector, path: '/sessions/reply-to-work' } );
	await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	const reference = await screen.findByRole( 'link', {
		name: 'I will check the existing palette.',
	} );
	expect( document.querySelector( `[data-message-id="${ original.id }"]` ) ).toBeVisible();
	const details = screen.getByRole( 'button', { name: 'Worked' } );
	expect( details ).toHaveAttribute( 'aria-expanded', 'false' );
	await user.click( reference );
	await waitFor( () =>
		expect( document.querySelector( `[data-message-id="${ original.id }"]` ) ).toHaveAttribute(
			'data-highlighted'
		)
	);
	expect( document.querySelector( `[data-message-id="${ original.id }"]` ) ).toHaveFocus();
	expect( details ).toHaveAttribute( 'aria-expanded', 'false' );
} );

it( 'uses the durable prompt identity after the entry is persisted', async () => {
	const prompt = {
		...promptEntry( 'Help with the palette' ),
		data: { source: 'prompt', text: 'Help with the palette', inputId: 'original-input' },
	} as SessionEntry;
	const { connector, input } = await setup( prompt );
	fireEvent.click( screen.getAllByRole( 'button', { name: 'Reply' } )[ 0 ] );
	setComposerText( input, 'Make it warmer' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'interactions-chat',
			'Make it warmer',
			expect.objectContaining( { reply: expect.objectContaining( { entryId: 'original-input' } ) } )
		)
	);
} );

it( 'shows one action row on the last message from each speaker, even across tool activity', async () => {
	const site = makeSite( { id: 'actions-site', path: '/sites/actions', running: true } );
	const summary = makeSession( {
		id: 'consecutive-actions',
		ownerSiteId: site.id,
		ownerSitePath: site.path,
	} );
	const lastUser = promptEntry( 'Make it shorter' );
	const lastAssistant = assistantTextEntry( 'The heading is updated.' );
	const connector = createFakeConnector(
		{
			sites: [ site ],
			sessions: [
				{
					summary,
					entries: [
						promptEntry( 'Update the heading' ),
						lastUser,
						assistantToolCallEntry( 'Read', { path: 'index.html' }, 'I will check the heading.' ),
						toolResultEntry( 'Current heading' ),
						lastAssistant,
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{ capabilities: { messageReplies: true } }
	);
	renderApp( { connector, path: '/sessions/consecutive-actions' } );
	await screen.findByText( 'The heading is updated.' );
	const messagesWithAction = ( name: string ) =>
		screen
			.getAllByRole( 'button', { name } )
			.map( ( button ) => button.closest< HTMLElement >( '[data-message-id]' )?.dataset.messageId );
	expect( messagesWithAction( 'Reply' ) ).toEqual( [ lastUser.id, lastAssistant.id ] );
	fireEvent.click( screen.getByRole( 'button', { name: 'Worked' } ) );
	expect( messagesWithAction( 'Reply' ) ).toEqual( [ lastUser.id, lastAssistant.id ] );
	expect( messagesWithAction( 'Copy message' ) ).toEqual( [ lastUser.id, lastAssistant.id ] );
} );
