import { STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { clearComposerDrafts } from '@/features/composer';
import { composerText, setComposerText } from '@/test/composer-input';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { aiSettings, createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import {
	promptEntry,
	assistantTextEntry,
	assistantToolCallEntry,
	agentQuestionEntry,
	askUserAnswerEntry,
	toolResultEntry,
	turnClosedEntry,
	visualAnnotationsEntry,
} from '@/test/session-entries';
import type { AgentRunEvent, SessionEntry } from '@/data/core';

beforeEach( () => {
	localStorage.clear();
	clearComposerDrafts();
} );
async function setup(
	prompt = promptEntry( 'Help with the palette' ),
	additionalEntries: SessionEntry[] = [],
	withImages = false
) {
	const site = makeSite( { id: 'one', path: '/sites/one', running: true } );
	const entries = [
		prompt,
		assistantTextEntry( 'Use a coral palette for the header.' ),
		turnClosedEntry( 'success' ),
		...additionalEntries,
	];
	const summary = makeSession( {
		id: 'interactions-chat',
		ownerSiteId: 'one',
		ownerSitePath: site.path,
		title: 'Palette',
	} );
	const connector = createFakeConnector(
		{ sites: [ site ], sessions: [ { summary, entries } ] },
		{
			...( withImages
				? { getAiSettings: async () => aiSettings( 'anthropic', [ 'wpcom', 'anthropic' ] ) }
				: {} ),
		}
	);
	renderApp( { connector, path: '/sessions/interactions-chat' } );
	await screen.findByText( 'Use a coral palette for the header.' );
	const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	return { connector, input, entries, summary };
}
it( 'keeps two actions inline in a narrow chat and reserves a slot for overflow when needed', async ( {
	onTestFinished,
} ) => {
	const width = vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockReturnValue( 360 );
	onTestFinished( () => width.mockRestore() );
	await setup();
	const actionsFor = ( text: string ) =>
		within( screen.getByText( text ).closest< HTMLElement >( '[data-message-id]' )! );
	const prompt = actionsFor( 'Help with the palette' );
	expect( prompt.getAllByRole( 'button' ) ).toEqual( [
		prompt.getByRole( 'button', { name: 'Copy message' } ),
		prompt.getByRole( 'button', { name: 'Reply' } ),
	] );
	const excerpt = 'Use a coral palette for the header.';
	const response = actionsFor( excerpt );
	const menu = response.getByRole( 'button', { name: 'Message actions' } );
	expect( response.getAllByRole( 'button' ) ).toEqual( [
		response.getByRole( 'button', { name: 'Copy message' } ),
		menu,
	] );
	fireEvent.click( menu );
	expect( await screen.findByRole( 'menuitem', { name: 'Branch in new chat' } ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'menuitem', { name: 'Reply' } ) );
	expect( screen.getByRole( 'button', { name: 'Remove reply' } ).parentElement ).toHaveTextContent(
		excerpt
	);
} );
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

it( 'sends an answer to a stopped question as a new reply to the saved question', async () => {
	const { connector, entries, summary } = await setup();
	const question = 'Which palette would you pick?';
	const savedQuestion = agentQuestionEntry( question, [ 'Coral', 'Blue' ], 'saved-question' );
	const timestamp = new Date().toISOString();
	const emit = ( event: AgentRunEvent[ 'event' ] ) =>
		connector.emit( 'onAgentEvent', { sessionId: summary.id, runId: 'question-run', event } );
	const questionGroup = () => screen.getByRole( 'group', { name: question } );
	act( () => {
		emit( { type: 'run.started', timestamp } );
		emit( {
			type: 'question.asked',
			timestamp,
			questions: [
				{
					question,
					options: [
						{ label: 'Coral', description: '' },
						{ label: 'Blue', description: '' },
					],
				},
			],
		} );
	} );
	expect(
		within( questionGroup() ).queryByRole( 'button', { name: 'Reply' } )
	).not.toBeInTheDocument();
	fireEvent.keyDown( screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ), {
		key: 'Escape',
	} );
	await waitFor( () =>
		expect( connector.interruptAgentRun ).toHaveBeenCalledWith( 'question-run' )
	);
	expect( connector.answerAgentQuestion ).toHaveBeenCalledWith( 'question-run', {
		[ question ]: STOPPED_WITHOUT_ANSWER,
	} );
	expect( within( questionGroup() ).getByRole( 'radio', { name: 'Blue' } ) ).toBeDisabled();

	connector.state.sessions = [
		{
			summary,
			entries: [
				...entries,
				savedQuestion,
				askUserAnswerEntry( 'stopped-answer', STOPPED_WITHOUT_ANSWER ),
				turnClosedEntry( 'interrupted' ),
			],
		},
	];
	act( () => emit( { type: 'run.interrupted', timestamp } ) );
	await waitFor( () =>
		expect( within( questionGroup() ).getByRole( 'radio', { name: 'Blue' } ) ).toBeEnabled()
	);
	const reply = { sessionId: summary.id, entryId: savedQuestion.id, excerpt: question };
	const input = screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
	setComposerText( input, 'Keep this draft' );
	fireEvent.click( within( questionGroup() ).getByRole( 'radio', { name: 'Blue' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			summary.id,
			'Blue',
			expect.objectContaining( { reply } )
		)
	);
	expect( composerText( input ) ).toBe( 'Keep this draft' );
	const chosen = within( questionGroup() ).getByRole( 'radio', { name: 'Blue' } );
	expect( chosen ).toBeChecked();
	expect( chosen ).toBeDisabled();
	expect( within( questionGroup() ).getByRole( 'radio', { name: 'Coral' } ) ).toBeDisabled();
	fireEvent.click( screen.getByRole( 'link', { name: question } ) );
	await waitFor( () => expect( questionGroup().parentElement ).toHaveFocus() );
} );

it( 'shows just the question when the user follows up with a regular message', async () => {
	const question = 'Which palette would you pick?';
	const entry = agentQuestionEntry( question, [ 'Coral', 'Blue' ] ) as SessionEntry & {
		data: object;
	};
	await setup( undefined, [
		{ ...entry, data: { ...entry.data, endsTurn: true } } as SessionEntry,
		turnClosedEntry( 'success' ),
		promptEntry( 'Use green instead.' ),
	] );

	expect( screen.getByText( question ) ).toBeVisible();
	expect( screen.getByText( 'Use green instead.' ) ).toBeVisible();
	expect( screen.queryByRole( 'radio' ) ).not.toBeInTheDocument();
	expect( screen.queryByText( 'Answered in the chat' ) ).not.toBeInTheDocument();
	expect( screen.queryByText( 'Not answered' ) ).not.toBeInTheDocument();
} );

it( 'answers questions that ended the turn with a message, not inside the run', async () => {
	const { connector, entries, summary } = await setup();
	const palette = 'Which palette would you pick?';
	const font = 'Which font would you pick?';
	const option = ( label: string ) => ( { label, description: '' } );
	const timestamp = new Date().toISOString();
	const emit = ( event: AgentRunEvent[ 'event' ] ) =>
		connector.emit( 'onAgentEvent', { sessionId: summary.id, runId: 'question-run', event } );
	act( () => {
		emit( { type: 'run.started', timestamp } );
		emit( {
			type: 'question.asked',
			timestamp,
			endsTurn: true,
			questions: [
				{ question: palette, options: [ option( 'Coral' ), option( 'Blue' ) ] },
				{ question: font, options: [ option( 'Serif' ), option( 'Sans' ) ] },
			],
		} );
	} );
	const saved = [
		agentQuestionEntry( palette, [ 'Coral', 'Blue' ], 'saved-palette' ),
		agentQuestionEntry( font, [ 'Serif', 'Sans' ], 'saved-font' ),
	].map( ( entry ) => ( {
		...entry,
		data: { ...( entry as { data: object } ).data, endsTurn: true },
	} ) ) as SessionEntry[];
	connector.state.sessions = [
		{ summary, entries: [ ...entries, ...saved, turnClosedEntry( 'success' ) ] },
	];
	act( () => {
		emit( { type: 'turn.completed', timestamp, status: 'success', sessionId: summary.id } );
		emit( { type: 'run.exited', timestamp, status: 'success', code: 0 } );
	} );
	const group = ( question: string ) => within( screen.getByRole( 'group', { name: question } ) );
	await waitFor( () =>
		expect( group( palette ).getByRole( 'radio', { name: 'Blue' } ) ).toBeEnabled()
	);

	const send = screen.getByRole( 'button', { name: 'Send answers' } );
	expect( send ).toBeDisabled();
	fireEvent.click( group( palette ).getByRole( 'radio', { name: 'Blue' } ) );
	fireEvent.click( group( font ).getByRole( 'radio', { name: 'Serif' } ) );
	expect( connector.continueSession ).not.toHaveBeenCalled();
	fireEvent.click( send );

	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			summary.id,
			`${ palette } → Blue\n${ font } → Serif`,
			expect.objectContaining( {
				reply: { sessionId: summary.id, entryId: 'saved-palette', excerpt: palette },
			} )
		)
	);
	expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
} );

it( 'drafts selections from an older question in the composer and sends them as a reply', async () => {
	const question = 'Which colors would you use?';
	const entry = agentQuestionEntry(
		question,
		[ 'Coral', 'Blue' ],
		'saved-question'
	) as SessionEntry & {
		data: object;
	};
	const { connector, input, summary } = await setup( undefined, [
		{ ...entry, data: { ...entry.data, multiSelect: true } } as SessionEntry,
		askUserAnswerEntry( 'stopped-answer', STOPPED_WITHOUT_ANSWER ),
		turnClosedEntry( 'interrupted' ),
	] );
	const card = within( screen.getByRole( 'group', { name: question } ) );
	const coral = card.getByRole( 'checkbox', { name: 'Coral' } );
	const blue = card.getByRole( 'checkbox', { name: 'Blue' } );
	expect( card.queryByRole( 'button', { name: 'Send reply' } ) ).not.toBeInTheDocument();

	setComposerText( input, 'Use these in the header.' );
	fireEvent.click( coral );
	expect( composerText( input ) ).toBe( 'Coral\n\nUse these in the header.' );
	fireEvent.click( coral );
	expect( composerText( input ) ).toBe( 'Use these in the header.' );
	expect( screen.queryByRole( 'button', { name: 'Remove reply' } ) ).not.toBeInTheDocument();

	fireEvent.click( blue );
	fireEvent.click( coral );
	expect( composerText( input ) ).toBe( 'Coral, Blue\n\nUse these in the header.' );
	expect( connector.continueSession ).not.toHaveBeenCalled();
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledExactlyOnceWith(
			summary.id,
			'Coral, Blue\n\nUse these in the header.',
			expect.objectContaining( {
				reply: { sessionId: summary.id, entryId: entry.id, excerpt: question },
			} )
		)
	);
} );

it( 'keeps reply actions off image galleries', async () => {
	await setup( {
		...promptEntry( '' ),
		data: {
			source: 'prompt',
			text: '',
			attachments: [ 'header.png', 'footer.png' ].map( ( name ) => ( {
				kind: 'image',
				name,
				previewDataUrl: 'data:image/png;base64,eA==',
			} ) ),
		},
	} as SessionEntry );
	expect( screen.getByRole( 'img', { name: 'footer.png' } ) ).toBeVisible();
	// Only the assistant response has a reply action.
	expect( screen.getAllByRole( 'button', { name: 'Reply' } ) ).toHaveLength( 1 );
} );

it( 'keeps Reply directly available on an image-only message in a narrow chat', async ( {
	onTestFinished,
} ) => {
	const width = vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockReturnValue( 360 );
	onTestFinished( () => width.mockRestore() );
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
	const { connector, input } = await setup( prompt, [], true );
	const image = within(
		screen
			.getByRole( 'img', { name: 'header.png' } )
			.closest< HTMLElement >( '[data-message-id]' )!
			.parentElement!.closest< HTMLElement >( '[data-message-id]' )!
	);
	const reply = image.getByRole( 'button', { name: 'Reply' } );
	expect( image.getAllByRole( 'button' ) ).toEqual( [
		image.getByRole( 'button', { name: 'View header.png' } ),
		reply,
	] );
	fireEvent.click( reply );
	expect( screen.getByText( 'Sent an image' ) ).toBeVisible();
	setComposerText( input, 'Make this heading larger' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'interactions-chat',
			'Make this heading larger',
			expect.objectContaining( {
				reply: {
					sessionId: 'interactions-chat',
					entryId: prompt.id + ':images:0-0',
					excerpt: 'Sent an image',
				},
				images: [ expect.objectContaining( { name: 'header.png', dataBase64: 'eA==' } ) ],
			} )
		)
	);
} );

it( 'links a saved image reply to the original photo without repeating the attachment or caption', async () => {
	const image = {
		kind: 'image',
		id: 'original',
		mimeType: 'image/png',
		size: 1,
		name: 'header.png',
		previewDataUrl: 'data:image/png;base64,eA==',
	};
	const source = {
		...promptEntry( 'ddd' ),
		data: { source: 'prompt', text: 'ddd', inputId: 'original-turn', attachments: [ image ] },
	} as SessionEntry;
	const entryId = 'original-turn:images:0-0';
	const response = {
		...promptEntry( 'test' ),
		data: {
			source: 'prompt',
			text: 'test',
			reply: { sessionId: 'interactions-chat', entryId, excerpt: 'Sent an image' },
			attachments: [ { ...image, id: 'reply-image:' + entryId } ],
		},
	} as SessionEntry;
	await setup( source, [ response ] );
	const reference = await screen.findByRole( 'link', { name: 'Sent an image' } );
	const original = screen.getByRole( 'img', { name: 'header.png' } );
	fireEvent.click( reference );
	await waitFor( () => expect( original.parentElement ).toHaveAttribute( 'data-highlighted' ) );
	const message = screen.getByText( 'ddd' ).closest< HTMLElement >( '[data-message-id]' )!;
	fireEvent.click( within( message ).getByRole( 'button', { name: 'Reply' } ) );
	expect( screen.getByRole( 'button', { name: 'Remove reply' } ).parentElement ).toHaveTextContent(
		'Sent an image'
	);
} );

it( 'uses a small linked crop for a photo note and preserves independently attached images', async () => {
	const photo = {
		kind: 'image',
		id: 'original',
		mimeType: 'image/png',
		size: 1,
		name: 'rose.png',
		previewDataUrl: 'data:image/png;base64,YQ==',
	};
	const original = {
		...promptEntry( 'original' ),
		data: { source: 'prompt', text: 'original', inputId: 'source', attachments: [ photo ] },
	} as SessionEntry;
	const entryId = 'source:images:0-0';
	const crop = {
		...photo,
		name: 'crop.png',
		id: 'photo-capture:crop',
		previewDataUrl: 'data:image/png;base64,Yg==',
	};
	const response = {
		...promptEntry( 'edit' ),
		data: {
			source: 'prompt',
			text: 'edit',
			reply: { sessionId: 'interactions-chat', entryId, excerpt: 'Sent an image' },
			attachments: [
				{ ...photo, id: 'manual', name: 'manual.png' },
				crop,
				{ ...photo, id: 'pasted', name: 'pasted.png' },
				{ ...photo, id: 'gallery-image:' + entryId },
			],
			visualAnnotations: [
				{ comment: 'Use this palette', imageIds: [ 'manual' ] },
				{
					comment: 'Brighten here',
					elementLabel: 'Selected area',
					imageIds: [ crop.id, 'pasted' ],
				},
			],
		},
	} as SessionEntry;
	await setup( original, [ response ] );
	const links = await screen.findAllByRole( 'link', { name: 'Sent an image' } );
	expect( links ).toHaveLength( 2 );
	expect( links[ 0 ].querySelector( 'img' ) ).toHaveAttribute( 'src', photo.previewDataUrl );
	expect( links[ 1 ].querySelector( 'img' ) ).toHaveAttribute( 'src', crop.previewDataUrl );
	expect( screen.queryByText( 'Sent an image' ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'Brighten here' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'View manual.png' } ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'View pasted.png' } ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'View crop.png' } ) ).not.toBeInTheDocument();
	fireEvent.click( links[ 1 ] );
	await waitFor( () =>
		expect( screen.getByRole( 'img', { name: 'rose.png' } ).parentElement ).toHaveAttribute(
			'data-highlighted'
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
	expect( screen.queryByRole( 'button', { name: 'Return to reply' } ) ).not.toBeInTheDocument();
	expect( screen.queryByText( /^\d+ repl(?:y|ies)$/ ) ).not.toBeInTheDocument();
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

it( 'offers actions on every completed message across tool activity', async () => {
	const site = makeSite( { id: 'actions-site', path: '/sites/actions', running: true } );
	const summary = makeSession( {
		id: 'consecutive-actions',
		ownerSiteId: site.id,
		ownerSitePath: site.path,
	} );
	const firstUser = promptEntry( 'Update the heading' );
	const firstAssistant = assistantToolCallEntry(
		'Read',
		{ path: 'index.html' },
		'I will check the heading.'
	);
	const lastUser = promptEntry( 'Make it shorter' );
	const lastAssistant = assistantTextEntry( 'The heading is updated.' );
	const connector = createFakeConnector( {
		sites: [ site ],
		sessions: [
			{
				summary,
				entries: [
					firstUser,
					lastUser,
					firstAssistant,
					toolResultEntry( 'Current heading' ),
					lastAssistant,
					turnClosedEntry( 'success' ),
				],
			},
		],
	} );
	renderApp( { connector, path: '/sessions/consecutive-actions' } );
	await screen.findByText( 'The heading is updated.' );
	const messagesWithAction = ( name: string ) =>
		screen
			.getAllByRole( 'button', { name } )
			.map( ( button ) => button.closest< HTMLElement >( '[data-message-id]' )?.dataset.messageId );
	expect( messagesWithAction( 'Reply' ) ).toEqual( [
		firstUser.id,
		lastUser.id,
		firstAssistant.id,
		lastAssistant.id,
	] );
	fireEvent.click( screen.getByRole( 'button', { name: 'Worked' } ) );
	expect( messagesWithAction( 'Reply' ) ).toEqual( [
		firstUser.id,
		lastUser.id,
		firstAssistant.id,
		lastAssistant.id,
	] );
	expect( messagesWithAction( 'Copy message' ) ).toEqual( [
		firstUser.id,
		lastUser.id,
		firstAssistant.id,
		lastAssistant.id,
	] );
} );

it.each( [ 'focus', 'live desktop', 'live browser', 'grid', 'closed', 'reply' ] )(
	'keeps the composer mounted for a gallery and sends the intended context (%s)',
	async ( mode ) => {
		const live = mode === 'live desktop' || mode === 'live browser';
		const focused = mode === 'focus' || live;
		const site = makeSite( { id: live ? 'wpcom:123' : 'photos', running: true } );
		const summary = makeSession( {
			id: 'photos-chat',
			ownerSiteId: site.id,
			ownerSitePath: site.path,
		} );
		const prompt = {
			...promptEntry( 'Choose a flower' ),
			data: {
				source: 'prompt',
				text: 'Choose a flower',
				attachments: [ 'rose.png', 'daisy.png' ].map( ( name, index ) => ( {
					kind: 'image',
					name,
					previewDataUrl: 'data:image/png;base64,' + ( index ? 'Yg==' : 'YQ==' ),
				} ) ),
			},
		} as SessionEntry;
		const connector = createFakeConnector(
			{
				preferences: { colorScheme: mode === 'live desktop' ? 'dark' : 'light' },
				sites: [ site ],
				sessions: [
					{
						summary,
						entries: [ prompt, assistantTextEntry( 'Which one?' ), turnClosedEntry( 'success' ) ],
					},
				],
			},
			{
				getAiSettings: async () => aiSettings( 'anthropic', [ 'wpcom', 'anthropic' ] ),
				capabilities: { localMachine: mode !== 'live browser' },
			}
		);
		renderApp( { connector, path: '/sessions/photos-chat' } );
		const stack = await screen.findByRole( 'button', { name: 'Open gallery of 2 images' } );
		const input = screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( input, 'Use this' );
		if ( mode === 'reply' )
			fireEvent.click( screen.getAllByRole( 'button', { name: 'Reply' } ).at( -1 )! );
		fireEvent.click( stack );
		const dialog = within( await screen.findByRole( 'dialog' ) );
		expect( dialog.getByRole( 'combobox' ) ).toBe( input );
		expect( composerText( input ) ).toBe( 'Use this' );
		fireEvent.click( dialog.getByRole( 'button', { name: 'View rose.png' } ) );
		expect( dialog.getByRole( 'button', { name: 'Edit' } ) ).toHaveTextContent( 'Edit' );
		const thumbnails = within( dialog.getByRole( 'group', { name: 'Image thumbnails' } ) );
		fireEvent.click( thumbnails.getByRole( 'button', { name: 'View daisy.png' } ) );
		setComposerText( input, 'Use this one.' );
		expect(
			dialog.queryByRole( 'button', { name: /Remove image reference/ } )
		).not.toBeInTheDocument();
		if ( mode === 'reply' )
			expect( dialog.getByRole( 'button', { name: 'Remove reply' } ) ).toBeVisible();
		if ( mode === 'grid' )
			fireEvent.click( dialog.getByRole( 'button', { name: 'Back to gallery' } ) );
		if ( mode === 'closed' ) {
			fireEvent.click( dialog.getByRole( 'button', { name: 'Close' } ) );
			await waitFor( () => expect( stack ).toHaveFocus() );
			expect( screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ) ).toBe( input );
			expect( composerText( input ) ).toBe( 'Use this one.' );
		}
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
		const [ id, text, options ] = connector.continueSession.mock.calls[ 0 ];
		expect( [ id, text ] ).toEqual( [ 'photos-chat', 'Use this one.' ] );
		expect( options?.images ?? [] ).toEqual(
			focused
				? [
						expect.objectContaining( {
							id: 'gallery-image:' + prompt.id + ':images:0-1',
							name: 'daisy.png',
							dataBase64: 'Yg==',
							mimeType: 'image/png',
						} ),
				  ]
				: []
		);
		if ( focused ) {
			expect( options?.reply ).toEqual( {
				sessionId: id,
				entryId: prompt.id + ':images:0-1',
				excerpt: 'Sent an image',
			} );
			const activity = await dialog.findByText( 'Editing image…' );
			expect( activity ).toBeVisible();
			expect( activity.closest( '[role="status"]' ) ).toBeInTheDocument();
			expect( within( activity ).getByRole( 'status', { hidden: true } ) ).toBeInTheDocument();
			expect( dialog.queryByLabelText( 'Jump to latest' ) ).not.toBeInTheDocument();
			fireEvent.click( thumbnails.getByRole( 'button', { name: 'View rose.png' } ) );
			expect( await dialog.findByText( 'Working…' ) ).toBeVisible();
			expect( dialog.queryByText( 'Editing image…' ) ).not.toBeInTheDocument();
			fireEvent.click( thumbnails.getByRole( 'button', { name: 'View daisy.png' } ) );
			expect( await dialog.findByText( 'Editing image…' ) ).toBeVisible();
			fireEvent.click( dialog.getByRole( 'button', { name: 'Back to gallery' } ) );
			expect( await dialog.findByText( 'Working…' ) ).toBeVisible();
			fireEvent.click( dialog.getByRole( 'button', { name: 'Close' } ) );
			const reference = await screen.findByRole( 'link', { name: 'Sent an image' } );
			expect( screen.getAllByRole( 'img', { name: 'daisy.png' } ) ).toHaveLength( 1 );
			fireEvent.click( reference );
			await waitFor( () =>
				expect( screen.getByRole( 'img', { name: 'daisy.png' } ).parentElement ).toHaveAttribute(
					'data-highlighted'
				)
			);
		} else if ( mode === 'reply' ) expect( options?.reply?.excerpt ).toBe( 'Which one?' );
		else expect( options?.reply ).toBeUndefined();
	}
);

it( 'only offers Edit while viewing an individual photo', async () => {
	const prompt = {
		...promptEntry( 'Photos' ),
		data: {
			source: 'prompt',
			text: 'Photos',
			attachments: [ 'rose.png', 'daisy.png' ].map( ( name ) => ( {
				kind: 'image',
				name,
				previewDataUrl: 'data:image/png;base64,eA==',
			} ) ),
		},
	} as SessionEntry;
	await setup( prompt, [], true );
	fireEvent.click( screen.getByRole( 'button', { name: 'Open gallery of 2 images' } ) );
	const gallery = await screen.findByRole( 'dialog', { name: 'Image gallery' } );
	const button = ( name: string ) => within( gallery ).getByRole( 'button', { name } );
	expect( within( gallery ).queryByRole( 'button', { name: 'Edit' } ) ).not.toBeInTheDocument();
	fireEvent.click( button( 'View rose.png' ) );
	fireEvent.click( button( 'Edit' ) );
	expect( gallery ).toHaveAccessibleName( 'rose.png' );
	expect( button( 'Edit' ) ).toHaveAttribute( 'aria-pressed', 'true' );
	const thumbnails = within( within( gallery ).getByRole( 'group', { name: 'Image thumbnails' } ) );
	fireEvent.click( thumbnails.getByRole( 'button', { name: 'View daisy.png' } ) );
	expect( button( 'Edit' ) ).toHaveAttribute( 'aria-pressed', 'true' );
	fireEvent.click( button( 'Edit' ) );
	fireEvent.click( button( 'Back to gallery' ) );
	expect( gallery ).toHaveAccessibleName( 'Image gallery' );
	expect( within( gallery ).queryByRole( 'button', { name: 'Edit' } ) ).not.toBeInTheDocument();
	fireEvent.click( button( 'Close' ) );
	await waitFor( () => expect( gallery ).not.toBeInTheDocument() );
} );

it( 'keeps AVIF photos viewable and downloadable without offering an unsendable annotation', async () => {
	const entry = {
		...promptEntry( 'Photo' ),
		data: {
			source: 'prompt',
			text: 'Photo',
			attachments: [
				{ kind: 'image', name: 'rose.avif', previewDataUrl: 'data:image/avif;base64,eA==' },
			],
		},
	} as SessionEntry;
	await setup( entry, [], true );
	fireEvent.click( screen.getByRole( 'button', { name: 'View rose.avif' } ) );
	const viewer = within( await screen.findByRole( 'dialog' ) );
	expect( viewer.getByRole( 'button', { name: 'Download' } ) ).toBeEnabled();
	expect( viewer.queryByRole( 'button', { name: 'Edit' } ) ).not.toBeInTheDocument();
	expect( viewer.getByRole( 'button', { name: 'Close' } ) ).toBeEnabled();
} );

it( 'keeps the model picker and its submenus above the gallery when the composer moves', async () => {
	const source = {
		...promptEntry( 'Photos' ),
		data: {
			source: 'prompt',
			text: 'Photos',
			attachments: [ 'rose.png', 'daisy.png' ].map( ( name ) => ( {
				kind: 'image',
				name,
				previewDataUrl: 'data:image/png;base64,eA==',
			} ) ),
		},
	} as SessionEntry;
	const { input } = await setup( source, [], true );
	setComposerText( input, 'Keep this draft' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Open gallery of 2 images' } ) );
	const gallery = await screen.findByRole( 'dialog', { name: 'Image gallery' } );
	const trigger = within( gallery ).getByRole( 'button', { name: 'Model' } );
	fireEvent.click( trigger );
	const menu = await screen.findByRole( 'menu', { name: 'Choose a model' } );
	expect( gallery.parentElement ).toContainElement( menu );
	const other = within( menu ).getByRole( 'menuitem', { name: 'Other models' } );
	other.focus();
	fireEvent.keyDown( other, { key: 'ArrowRight' } );
	const submenu = await screen.findByRole( 'menu', { name: 'Other models' } );
	expect( gallery.parentElement ).toContainElement( submenu );
	fireEvent.keyDown( submenu, { key: 'Escape' } );
	await waitFor( () => expect( submenu ).not.toBeInTheDocument() );
	fireEvent.keyDown( menu, { key: 'Escape' } );
	await waitFor( () => expect( trigger ).toHaveFocus() );
	expect( gallery ).toBeVisible();
	expect( composerText( input ) ).toBe( 'Keep this draft' );
} );
