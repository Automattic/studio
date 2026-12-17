import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
	loadedSession,
	renderConversation,
} from '@/features/chats/session-view/conversation/test-render';
import { createFakeConnector } from '@/test/fake-connector';
import {
	agentQuestionEntry,
	assistantTextEntry,
	assistantToolCallEntry,
	promptEntry,
	toolResultEntry,
	turnClosedEntry,
	visualAnnotationsEntry,
} from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

it( 'shows image notes without a redundant label and keeps actual element references', () => {
	const previewDataUrl = 'data:image/png;base64,eA==';
	const image = ( id: string ) => ( {
		id,
		kind: 'image',
		name: `${ id }.png`,
		previewDataUrl,
	} );
	renderConversation(
		loadedSession( [
			{
				...promptEntry( '3 annotations submitted' ),
				data: {
					source: 'prompt',
					attachments: [ image( 'Drawing' ), image( 'Area' ), { kind: 'file', name: 'brief.md' } ],
					visualAnnotations: [
						{ comment: 'Raise this curve', elementLabel: 'Drawing', imageIds: [ 'Drawing' ] },
						{ comment: 'Add space here', elementLabel: 'Selected area', imageIds: [ 'Area' ] },
						{ comment: 'Shorten the heading', tag: 'h1', elementLabel: 'h1.hero' },
					],
				},
			} as unknown as SessionEntry,
		] )
	);

	expect( screen.getByRole( 'img', { name: 'Drawing.png' } ) ).toHaveAttribute(
		'src',
		previewDataUrl
	);
	expect( screen.getByRole( 'img', { name: 'Area.png' } ) ).toBeInTheDocument();
	expect( screen.queryByText( 'Drawing', { exact: true } ) ).not.toBeInTheDocument();
	expect( screen.queryByText( 'Selected area', { exact: true } ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'h1.hero', { exact: true } ) ).toAppearBefore(
		screen.getByText( 'Shorten the heading' )
	);
	expect( screen.getByText( 'brief.md', { exact: true } ) ).toBeVisible();
	const drawing = screen.getByText( 'Raise this curve' ).closest( '[data-side="user"]' );
	const area = screen.getByText( 'Add space here' ).closest( '[data-side="user"]' );
	expect( drawing ).not.toHaveAttribute( 'data-joined-below' );
	expect( area ).not.toHaveAttribute( 'data-joined-above' );
	expect( area ).toHaveAttribute( 'data-joined-below' );
} );

describe( 'Conversation copy buttons', () => {
	it( 'copies each message from each speaker, including every part of an assistant reply', async () => {
		const { connector } = renderConversation(
			loadedSession( [
				promptEntry( 'Hello there' ),
				promptEntry( 'One more thing' ),
				assistantTextEntry( 'Earlier reply.' ),
				assistantTextEntry( 'First part.', 'Second part.' ),
			] )
		);

		expect( screen.queryByRole( 'button', { name: /^Worked/ } ) ).not.toBeInTheDocument();
		const buttons = screen.getAllByRole( 'button', { name: 'Copy message' } );
		expect( buttons ).toHaveLength( 4 );
		fireEvent.click( buttons[ 1 ] );
		await waitFor( () => expect( connector.copyText ).toHaveBeenCalledWith( 'One more thing' ) );
		await waitFor( () =>
			expect( within( buttons[ 1 ].parentElement! ).getByRole( 'status' ) ).toHaveTextContent(
				'Copied'
			)
		);
		expect( screen.queryByRole( 'tooltip' ) ).not.toBeInTheDocument();
		fireEvent.click( buttons[ 3 ] );
		await waitFor( () =>
			expect( connector.copyText ).toHaveBeenCalledWith( 'First part.\n\nSecond part.' )
		);
	} );
} );

it( 'groups all agent content between consecutive user messages', () => {
	const view = renderConversation(
		loadedSession( [
			promptEntry( 'Keep the colors.' ),
			promptEntry( 'Keep the layout too.' ),
			agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ], 'color', 'Blue' ),
			assistantTextEntry( 'Keeping blue.', 'The layout is unchanged.' ),
			turnClosedEntry( 'success' ),
			promptEntry( 'Thank you.' ),
			promptEntry( 'That is all.' ),
			assistantToolCallEntry( 'Read', { file_path: '/tmp/theme.css' }, 'Checking once more.' ),
			toolResultEntry( 'styles' ),
			assistantTextEntry( 'All set.' ),
			turnClosedEntry( 'success' ),
		] )
	);
	const groups = Array.from( view.container.querySelectorAll( '[data-speaker]' ) );
	expect( groups.map( ( group ) => group.getAttribute( 'data-speaker' ) ) ).toEqual( [
		'user',
		'assistant',
		'user',
		'assistant',
	] );
	expect( groups[ 0 ] ).toHaveTextContent( 'Keep the colors.Keep the layout too.' );
	expect( groups[ 1 ] ).toContainElement( screen.getByRole( 'group', { name: 'Which color?' } ) );
	expect( groups[ 1 ] ).toHaveTextContent( 'Keeping blue.' );
	expect( groups[ 1 ] ).toHaveTextContent( 'The layout is unchanged.' );
	expect( groups[ 2 ] ).toHaveTextContent( 'Thank you.That is all.' );
	const header = screen.getAllByRole( 'button', { name: /^Worked/ } )[ 0 ];
	fireEvent.click( header );
	expect( groups[ 3 ] ).toHaveTextContent( 'Checking once more.' );
	expect( groups[ 3 ] ).toHaveTextContent( 'All set.' );
	expect( view.container.querySelectorAll( '[data-speaker]' ) ).toHaveLength( 4 );
} );

it.each( [ 'running', 'success', 'interrupted', 'error' ] )(
	'keeps every agent message visible when %s tool details are collapsed',
	( status ) => {
		const entries = [
			promptEntry( 'Update the header.' ),
			assistantToolCallEntry(
				'Read',
				{ file_path: '/tmp/header.html' },
				'I’ll inspect the header.'
			),
			toolResultEntry( 'Header contents' ),
			assistantTextEntry( 'I found the title.' ),
			assistantToolCallEntry(
				'Edit',
				{ file_path: '/tmp/header.html' },
				'I’ll update both layouts.'
			),
			toolResultEntry( 'Updated' ),
			assistantTextEntry( 'The header is updated.' ),
			...( status === 'running' ? [] : [ turnClosedEntry( status ) ] ),
		];
		const session = loadedSession( entries );
		renderConversation( session, { isRunning: status === 'running', startedAt: Date.now() } );
		const messages = [
			'I’ll inspect the header.',
			'I found the title.',
			'I’ll update both layouts.',
			'The header is updated.',
		];
		const header = screen.getByRole( 'button', { name: /^(Working|Worked|You stopped|Failed)/ } );
		expect( header ).toHaveAttribute( 'aria-expanded', 'false' );
		for ( const message of messages ) {
			expect( screen.getByText( message ) ).toBeVisible();
		}
		fireEvent.click( header );
		fireEvent.click( header );
		for ( const message of messages ) {
			expect( screen.getAllByText( message ) ).toHaveLength( 1 );
			expect( screen.getByText( message ) ).toBeVisible();
		}
	}
);

describe( 'Conversation tool rows', () => {
	it( 'shows long tool results in the opened details without an extra toggle', () => {
		const longOutput = Array.from(
			{ length: 13 },
			( _, index ) => `output line ${ index + 1 }`
		).join( '\n' );
		renderConversation(
			loadedSession( [
				assistantToolCallEntry( 'Bash', { command: 'npm test' } ),
				toolResultEntry( longOutput ),
			] )
		);

		fireEvent.click( screen.getByRole( 'button', { name: /^Worked/ } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Run terminal command' } ) );

		expect( screen.getByText( /output line 13/ ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Show more' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Show less' } ) ).not.toBeInTheDocument();
	} );

	it( 'uses WP-CLI summaries while preserving the raw command in details', () => {
		const command =
			'post list --post_type=post --post_status=publish --fields=ID,post_title --format=table';
		renderConversation(
			loadedSession( [
				assistantToolCallEntry( 'wp_cli', { nameOrPath: "Shaun's Blog", command } ),
				toolResultEntry( 'ID\tpost_title\n1\tHello world' ),
			] )
		);

		fireEvent.click( screen.getByRole( 'button', { name: /^Worked/ } ) );
		const toolRow = screen.getByRole( 'button', { name: 'List published posts' } );
		expect( screen.queryByText( /--fields=ID/ ) ).not.toBeInTheDocument();

		fireEvent.click( toolRow );

		expect(
			screen.getByText( ( content ) => content.includes( `wp ${ command }` ) )
		).toBeInTheDocument();
	} );

	it( 'combines the tool label and detail in the row accessible name', () => {
		renderConversation(
			loadedSession( [ assistantToolCallEntry( 'Read', { file_path: '/tmp/studio/app.tsx' } ) ] )
		);

		fireEvent.click( screen.getByRole( 'button', { name: /^Worked/ } ) );
		expect( screen.getByRole( 'button', { name: 'Read studio/app.tsx' } ) ).toBeInTheDocument();
	} );

	it( 'hides the raw Ask User tool row while showing the question UI', () => {
		const question = "What kind of vibe do you want for your blog's design?";
		renderConversation(
			loadedSession( [
				assistantToolCallEntry( 'AskUserQuestion', {
					questions: [
						{
							question,
							options: [
								{ label: 'Minimal & Clean', description: '' },
								{ label: 'Warm & Cozy', description: '' },
							],
						},
					],
				} ),
				agentQuestionEntry( question, [ 'Minimal & Clean', 'Warm & Cozy' ] ),
			] ),
			{ pendingQuestions: new Set( [ question ] ) }
		);

		expect( screen.queryByText( 'Ask user' ) ).not.toBeInTheDocument();
		expect( screen.getByText( question ) ).toBeInTheDocument();
		expect( screen.getByRole( 'radio', { name: 'Minimal & Clean' } ) ).toBeInTheDocument();
	} );
} );

describe( 'structured chat responses', () => {
	const renderEntries = ( entries: unknown[], connector = createFakeConnector() ) =>
		renderConversation( loadedSession( entries as SessionEntry[] ), { connector } );

	it.each( [ false, true ] )( 'expands tool results and errors (error: %s)', async ( isError ) => {
		renderEntries( [
			{
				type: 'message',
				id: 'tool',
				message: {
					role: 'assistant',
					content: [ { type: 'toolCall', id: 'read', name: 'read', arguments: { path: 'x' } } ],
				},
			},
			{
				type: 'message',
				id: 'result',
				message: {
					role: 'toolResult',
					toolCallId: 'read',
					content: [
						{
							type: 'text',
							text: isError ? '\u001b[2mFile is unavailable\u001b[22m' : '**File contents**',
						},
					],
					isError,
				},
			},
		] );
		fireEvent.click( screen.getByRole( 'button', { name: /^Worked/ } ) );
		const tool = await screen.findByRole( 'button', { name: 'read' } );
		expect( tool ).toHaveAttribute( 'aria-expanded', String( isError ) );
		if ( ! isError ) {
			fireEvent.click( tool );
		}
		expect(
			screen.getByText( isError ? 'File is unavailable' : /File contents/ )
		).toBeInTheDocument();
		expect( tool ).toHaveAttribute( 'aria-expanded', 'true' );
	} );

	const artifact = ( widgetProps: Record< string, unknown > ) => ( {
		type: 'custom',
		id: 'image',
		customType: 'studio.chat_artifact',
		data: { version: 1, id: 'capture', widgets: [ { type: 'media', widgetProps } ] },
	} );

	it( 'renders image artifacts with their accessible description', async () => {
		renderEntries( [
			artifact( {
				mediaKind: 'image',
				url: 'https://example.com/capture.png',
				alt: 'Mobile homepage capture',
			} ),
		] );
		expect( await screen.findByRole( 'img', { name: 'Mobile homepage capture' } ) ).toHaveAttribute(
			'src',
			'https://example.com/capture.png'
		);
	} );

	it( 'reports a missing local image without losing the transcript', async () => {
		const connector = createFakeConnector();
		connector.readLocalMediaFile.mockRejectedValue( new Error( 'File not found' ) );
		renderEntries(
			[
				artifact( { mediaKind: 'image', source: { type: 'local', path: '/missing/capture.png' } } ),
				{
					type: 'message',
					id: 'reply',
					message: { role: 'assistant', content: [ { type: 'text', text: 'Still available' } ] },
				},
			],
			connector
		);
		expect( await screen.findByText( 'Image could not load' ) ).toBeVisible();
		expect( screen.getByText( 'Still available' ) ).toBeVisible();
	} );

	it( 'renders a stopped status and failure details alongside a later response', async () => {
		renderEntries( [
			{
				type: 'custom',
				id: 'stop',
				customType: 'studio.turn_closed',
				data: { status: 'interrupted' },
			},
			{
				type: 'custom',
				id: 'error',
				customType: 'studio.turn_closed',
				data: { status: 'error', errorMessage: 'Connection lost. Try again.' },
			},
			{
				type: 'message',
				id: 'recovery',
				message: {
					role: 'assistant',
					content: [
						{ type: 'thinking', thinking: 'Internal reasoning' },
						{ type: 'text', text: 'Ready to continue' },
					],
				},
			},
		] );
		expect( await screen.findByText( 'You stopped' ) ).toBeVisible();
		expect( screen.queryByText( 'Interrupted by you' ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'Connection lost. Try again.' ) ).toHaveAttribute( 'role', 'alert' );
		expect( screen.getByText( 'Ready to continue' ) ).toBeVisible();
		expect( screen.queryByText( 'Internal reasoning' ) ).not.toBeInTheDocument();
	} );
} );

describe( 'Conversation activity groups', () => {
	it( 'keeps the final answer visible while completed activity starts collapsed', () => {
		renderConversation(
			loadedSession( [
				promptEntry( 'Check my site' ),
				assistantToolCallEntry( 'Read', { file_path: '/tmp/theme.css' }, 'Checking the theme.' ),
				toolResultEntry( 'contents' ),
				assistantTextEntry( 'Everything looks good.' ),
				turnClosedEntry( 'success' ),
			] )
		);
		const header = screen.getByRole( 'button', { name: /^Worked/ } );
		expect( header ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.getByText( 'Everything looks good.' ) ).toBeVisible();
		expect( screen.getByText( 'Checking the theme.' ) ).toBeVisible();
		fireEvent.click( header );
		expect( screen.getByText( 'Checking the theme.' ) ).toBeVisible();
		expect( screen.getByText( 'Everything looks good.' ) ).toBeVisible();
	} );
	it( 'shows the design system inside the final reply without a separate update announcement', () => {
		const designWrite = ( id: string ) => [
			assistantToolCallEntry( 'Write', { path: 'DESIGN.md' } ),
			{
				type: 'custom',
				id,
				timestamp: '2026-06-05T12:00:03.000Z',
				customType: 'studio.chat_artifact',
				data: {
					version: 1,
					id,
					widgets: [ { type: 'site-preview', widgetProps: { path: DESIGN_SYSTEM_PREVIEW_PATH } } ],
				},
			} as unknown as SessionEntry,
			toolResultEntry( 'Wrote DESIGN.md' ),
		];
		const entries = [
			promptEntry( 'Make it greener' ),
			...designWrite( 'first' ),
			...designWrite( 'second' ),
			assistantToolCallEntry( 'Read', { file_path: '/tmp/theme.css' }, 'Checking the theme.' ),
			toolResultEntry( 'contents' ),
		];
		const { rerenderSession } = renderConversation( loadedSession( entries ), {
			isRunning: true,
			startedAt: Date.now(),
		} );
		expect(
			screen.queryByRole( 'button', { name: 'Open Design System' } )
		).not.toBeInTheDocument();

		rerenderSession(
			loadedSession( [
				...entries,
				assistantTextEntry(
					`Updated the [design system](${ DESIGN_SYSTEM_PREVIEW_PATH }) to make the site greener.`
				),
				turnClosedEntry( 'success' ),
			] )
		);
		expect( screen.getByRole( 'button', { name: /^Worked/ } ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		expect( screen.getAllByRole( 'button', { name: 'Open Design System' } ) ).toHaveLength( 1 );
		expect(
			screen.getByRole( 'button', { name: 'Open Design System' } ).closest( 'p' )
		).toHaveTextContent( 'Updated the Design System to make the site greener.' );
		expect( screen.queryByText( /was updated/ ) ).not.toBeInTheDocument();
	} );

	it.each( [
		[ { path: '/studio-auto-login?user=staff', user: 'staff' }, 'Open staff admin' ],
		[ { path: '/studio-auto-login' }, 'Open wp-admin' ],
	] )( 'offers wp-admin once, after the closing message', ( widgetProps, name ) => {
		const verified = {
			type: 'custom',
			id: 'verified',
			timestamp: '2026-06-05T12:00:03.000Z',
			customType: 'studio.chat_artifact',
			data: { version: 1, id: 'verified', widgets: [ { type: 'admin-link', widgetProps } ] },
		} as unknown as SessionEntry;
		renderConversation(
			loadedSession( [
				promptEntry( 'Simplify the backend' ),
				assistantToolCallEntry( 'verify_curated_admin', {} ),
				verified,
				toolResultEntry( 'All checks passed' ),
				assistantTextEntry( 'The backend is simpler now.' ),
				turnClosedEntry( 'success' ),
			] )
		);

		const button = screen.getByRole( 'button', { name } );
		expect(
			screen.getByText( 'The backend is simpler now.' ).compareDocumentPosition( button ) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	} );

	it( 'automatically collapses activity while keeping a pending question available', () => {
		renderConversation(
			loadedSession( [
				promptEntry( 'Check my site' ),
				assistantToolCallEntry( 'Read', { file_path: '/tmp/theme.css' }, 'Checking the theme.' ),
				toolResultEntry( 'contents' ),
				agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ] ),
			] ),
			{ isRunning: true, startedAt: Date.now(), pendingQuestions: new Set( [ 'Which color?' ] ) }
		);
		const header = screen.getByRole( 'button', { name: /^Waiting/ } );
		expect( header ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.getByRole( 'radio', { name: 'Blue' } ) ).toBeVisible();
		fireEvent.click( header );
		expect( header ).toHaveAttribute( 'aria-expanded', 'true' );
		expect( screen.getByText( 'Checking the theme.' ) ).toBeVisible();
		expect( screen.getByRole( 'radio', { name: 'Blue' } ) ).toBeVisible();
	} );
} );

it( 'shows the answered question before the work it prompted', () => {
	renderConversation(
		loadedSession( [
			promptEntry( 'Change the background' ),
			agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ], 'color', 'Blue' ),
			assistantToolCallEntry( 'Read', { file_path: '/tmp/style.css' }, 'I’ll use blue.' ),
		] ),
		{ isRunning: true, startedAt: Date.now() }
	);
	const question = screen.getByText( 'Which color?' );
	const followup = screen.getByText( 'I’ll use blue.' );
	expect(
		question.compareDocumentPosition( followup ) & Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	const header = screen.getByRole( 'button', { name: /^Working/ } );
	fireEvent.click( header );
	for ( const id of header.getAttribute( 'aria-controls' )!.split( ' ' ) ) {
		expect( document.getElementById( id ) ).not.toContainElement( question );
	}
	expect( question ).toBeVisible();
	expect( screen.getByText( 'Blue', { exact: true } ) ).toBeVisible();
} );

it( 'keeps the chosen answer visible between work sections after completion', async () => {
	renderConversation(
		loadedSession( [
			promptEntry( 'Change the colors' ),
			assistantTextEntry( 'Checking the palette.' ),
			agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ], 'color', 'Blue' ),
			assistantToolCallEntry( 'Read', { file_path: '/tmp/style.css' }, 'I’ll use blue.' ),
			toolResultEntry( 'styles' ),
			assistantTextEntry( 'Updated the background.' ),
			turnClosedEntry( 'success' ),
		] )
	);
	const header = screen.getByRole( 'button', { name: /^Worked/ } );
	const question = screen.getByText( 'Which color?' );
	expect( header ).toHaveAttribute( 'aria-expanded', 'false' );
	expect( question ).toBeVisible();
	expect( screen.getByText( 'Blue', { exact: true } ) ).toBeVisible();
	expect( screen.getByText( 'Updated the background.' ) ).toBeVisible();
	expect( screen.getByText( 'Checking the palette.' ) ).toBeVisible();
	expect( screen.getByText( 'I’ll use blue.' ) ).toBeVisible();
	fireEvent.click( header );
	const before = screen.getByText( 'Checking the palette.' );
	const after = screen.getByText( 'I’ll use blue.' );
	const card = question.closest( 'fieldset' )!.parentElement!;
	expect( card ).not.toHaveAttribute( 'data-joined-above' );
	expect( card ).not.toHaveAttribute( 'data-joined-below' );
	expect( before.closest( '[data-message-id]' ) ).not.toHaveAttribute( 'data-joined-below' );
	expect( after.closest( '[data-message-id]' ) ).not.toHaveAttribute( 'data-joined-above' );
	expect(
		before.compareDocumentPosition( question ) & Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect(
		question.compareDocumentPosition( after ) & Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	for ( const id of header.getAttribute( 'aria-controls' )!.split( ' ' ) ) {
		expect( document.getElementById( id ) ).not.toContainElement( question );
	}
	fireEvent.click( header );
	await waitFor( () => expect( screen.getByText( 'I’ll use blue.' ) ).toBeVisible() );
	expect( card ).not.toHaveAttribute( 'data-joined-above' );
	expect( card ).not.toHaveAttribute( 'data-joined-below' );
	expect( question ).toBeVisible();
	expect( screen.getByText( 'Blue', { exact: true } ) ).toBeVisible();
} );

it( 'joins consecutive question cards and separates them from the reply when streaming completes', () => {
	const entries = [
		promptEntry( 'Ask me two questions' ),
		agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ], 'color', 'Blue' ),
		agentQuestionEntry( 'Which season?', [ 'Spring', 'Autumn' ], 'season', 'Spring' ),
		assistantTextEntry( 'Blue skies in spring.' ),
	];
	const view = renderConversation( loadedSession( entries ), {
		isRunning: true,
		startedAt: Date.now(),
	} );
	const expectQuestionGroup = () => {
		const firstCard = screen.getByRole( 'group', { name: 'Which color?' } ).parentElement!;
		const card = screen.getByRole( 'group', { name: 'Which season?' } ).parentElement!;
		const reply = screen.getByText( 'Blue skies in spring.' );
		expect( firstCard ).toHaveAttribute( 'data-joined-below' );
		expect( card ).toHaveAttribute( 'data-joined-above' );
		expect( card ).not.toHaveAttribute( 'data-joined-below' );
		expect( reply.closest( '[data-message-id]' ) ).not.toHaveAttribute( 'data-joined-above' );
		expect( card.closest( '[data-turn-activity]' ) ).toContainElement( reply );
		expect( reply ).toBeVisible();
	};
	expectQuestionGroup();
	view.rerenderSession( loadedSession( [ ...entries, turnClosedEntry( 'success' ) ] ) );
	expectQuestionGroup();
	expect( screen.queryByRole( 'button', { name: /^Worked/ } ) ).not.toBeInTheDocument();
} );

it( 'does not offer a disclosure for a question with no work details', () => {
	renderConversation(
		loadedSession( [
			promptEntry( 'Pick a color' ),
			agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ], 'color', 'Blue' ),
			turnClosedEntry( 'success' ),
		] )
	);
	expect( screen.queryByRole( 'button', { name: /^Worked/ } ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'Which color?' ) ).toBeVisible();
	expect( screen.getByText( 'Blue', { exact: true } ) ).toBeVisible();
} );

it.each( [
	{ following: 'none', expected: 'Earlier reply.' },
	{ following: 'reply', expected: 'Latest reply.' },
	{ following: 'working', expected: null },
] )(
	'keeps only the latest final agent action row visible with $following after it',
	( { following, expected } ) => {
		const entries = [
			promptEntry( 'Hello' ),
			assistantTextEntry( 'Earlier reply.' ),
			turnClosedEntry( 'success' ),
		];
		if ( following === 'reply' )
			entries.push(
				promptEntry( 'Continue' ),
				assistantTextEntry( 'Latest reply.' ),
				turnClosedEntry( 'success' )
			);
		if ( following === 'working' )
			entries.push(
				promptEntry( 'Continue' ),
				assistantToolCallEntry( 'Read', { path: 'theme.json' }, 'Checking the theme.' )
			);
		const view = renderConversation( loadedSession( entries ), {
			isRunning: following === 'working',
			startedAt: Date.now(),
		} );
		if ( following === 'working' ) {
			const update = screen.getByText( 'Checking the theme.' ).closest( '[data-message-id]' );
			expect( update ).toBeVisible();
			expect( update ).not.toHaveAttribute( 'data-actions-visible' );
		}
		const visible = view.container.querySelectorAll( '[data-actions-visible]' );
		expect( visible ).toHaveLength( expected ? 1 : 0 );
		if ( expected ) expect( visible[ 0 ] ).toHaveTextContent( expected );
	}
);

it( 'shows image attachments as static thumbnails', () => {
	const entry = promptEntry( 'Two views' );
	const attachments = [ 'desktop.png', 'mobile.png' ].map( ( name ) => ( {
		kind: 'image',
		name,
		previewDataUrl: 'data:image/png;base64,eA==',
	} ) );
	renderConversation(
		loadedSession( [
			{
				...entry,
				data: { source: 'prompt', text: 'Two views', attachments },
			} as unknown as SessionEntry,
		] )
	);
	for ( const { name } of attachments ) {
		const thumbnail = screen.getByRole( 'img', { name } );
		expect( thumbnail ).toBeVisible();
		expect( thumbnail.tabIndex ).toBe( 0 );
		expect( thumbnail.closest( 'button' ) ).toBeNull();
	}
} );

describe( 'chat timestamps', () => {
	const at = ( entry: SessionEntry, date: Date ): SessionEntry => ( {
		...entry,
		timestamp: date.toISOString(),
	} );

	it( 'places timestamps and branch markers between speaker groups', () => {
		const start = new Date( 2026, 4, 6, 10 );
		const response = at( assistantTextEntry( 'Here is the first draft.' ), start );
		const view = renderConversation(
			loadedSession( [
				at( promptEntry( 'Start a draft' ), start ),
				response,
				at( turnClosedEntry( 'success' ), start ),
				{
					type: 'custom',
					customType: 'studio.branch_origin',
					id: 'origin',
					parentId: null,
					timestamp: start.toISOString(),
					data: { sessionId: 'parent', entryId: response.id },
				} as SessionEntry,
				at( promptEntry( 'Try a different opening' ), start ),
				at( promptEntry( 'Keep the ending' ), new Date( 2026, 4, 6, 11 ) ),
			] )
		);
		const transcript = view.container.querySelector( '[data-session-id]' )!;
		expect(
			Array.from(
				transcript.children,
				( row ) => row.getAttribute( 'data-speaker' ) ?? row.tagName
			)
		).toEqual( [ 'TIME', 'user', 'assistant', 'marker', 'user', 'TIME', 'user' ] );
	} );

	it( 'counts quiet time from the end of work and splits consecutive prompts at 15 minutes', () => {
		const start = new Date( 2026, 4, 6, 10 );
		const end = new Date( 2026, 4, 6, 11 );
		const followUp = new Date( 2026, 4, 6, 11, 14, 59 );
		const later = new Date( 2026, 4, 6, 11, 29, 59 );
		const view = renderConversation(
			loadedSession( [
				at( promptEntry( 'First' ), start ),
				at( turnClosedEntry( 'success' ), end ),
				at( promptEntry( 'Follow-up' ), followUp ),
				at( promptEntry( 'Later' ), later ),
			] )
		);
		expect(
			Array.from( view.container.querySelectorAll( 'time' ), ( time ) => time.dateTime )
		).toEqual( [ start.toISOString(), later.toISOString() ] );
		expect( screen.getByText( 'Later' ).closest( '[data-side]' ) ).not.toHaveAttribute(
			'data-joined-above'
		);
	} );

	it( 'labels a new local day even across a short pause and skips invalid dates', () => {
		const today = new Date();
		today.setHours( 0, 1, 0, 0 );
		const yesterday = new Date( today.getTime() - 120_000 );
		const view = renderConversation(
			loadedSession( [
				{ ...promptEntry( 'Legacy' ), timestamp: 'invalid' },
				at( promptEntry( 'Late' ), yesterday ),
				at( promptEntry( 'Early' ), today ),
			] )
		);
		expect( view.container.querySelectorAll( 'time' ) ).toHaveLength( 2 );
		expect( screen.getByText( /^Yesterday / ) ).toAppearBefore( screen.getByText( 'Late' ) );
		expect( screen.getByText( /^Today / ) ).toAppearBefore( screen.getByText( 'Early' ) );
	} );

	it( 'marks only the last note read during tool use until a visible reply', () => {
		const prompt = visualAnnotationsEntry( [
			{ comment: 'First note' },
			{ comment: 'Last note' },
		] );
		const view = renderConversation( loadedSession( [ prompt ] ), { isRunning: true } );
		expect( screen.queryByText( /^Read / ) ).not.toBeInTheDocument();
		const response = at(
			assistantToolCallEntry( 'Bash', { command: 'pwd' } ),
			new Date( '2026-06-05T12:00:05.000Z' )
		);
		const entries = [
			prompt,
			response,
			{ ...assistantToolCallEntry( 'Edit' ), timestamp: '2026-06-05T12:00:09.000Z' },
		];
		view.rerenderSession( loadedSession( entries ) );
		const receipt = screen.getByText( /^Read / );
		expect( receipt ).toHaveAttribute( 'datetime', response.timestamp );
		expect( screen.getByText( 'Last note' ).closest( '[data-message-id]' ) ).toContainElement(
			receipt
		);
		expect( view.container.querySelectorAll( 'time' ) ).toHaveLength( 2 );
		view.rerenderSession( loadedSession( [ ...entries, assistantTextEntry( 'Done.' ) ] ) );
		expect( screen.queryByText( /^Read / ) ).not.toBeInTheDocument();
		view.rerenderSession(
			loadedSession( [ ...entries, promptEntry( 'Next' ), turnClosedEntry( 'error' ) ] )
		);
		expect( screen.queryByText( /^Read / ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the receipt hidden after a reply to images even when more tools run', () => {
		const attachments = [ 'desktop.png', 'mobile.png' ].map( ( name ) => ( {
			kind: 'image',
			name,
			previewDataUrl: 'data:image/png;base64,eA==',
		} ) );
		renderConversation(
			loadedSession( [
				{
					...promptEntry( '' ),
					data: { source: 'prompt', text: '', attachments },
				} as unknown as SessionEntry,
				assistantTextEntry( 'I reviewed both screenshots.' ),
				assistantToolCallEntry( 'Bash', { command: 'pwd' } ),
			] ),
			{ isRunning: true }
		);
		expect( screen.getByRole( 'img', { name: 'mobile.png' } ) ).toBeVisible();
		expect( screen.queryByText( /^Read / ) ).not.toBeInTheDocument();
	} );

	it( 'waits for fresh output after a correction inside an active turn', () => {
		const steer = {
			...promptEntry( 'Use blue' ),
			data: { source: 'steer', text: 'Use blue' },
		} as SessionEntry;
		const entries = [ promptEntry( 'Change the header' ), assistantTextEntry( 'Sure.' ), steer ];
		const view = renderConversation( loadedSession( entries ), { isRunning: true } );
		expect( screen.queryByText( /^Read / ) ).not.toBeInTheDocument();
		view.rerenderSession(
			loadedSession( [ ...entries, assistantToolCallEntry( 'Edit', { path: 'theme.json' } ) ] )
		);
		expect( screen.getByText( 'Use blue' ).closest( '[data-message-id]' ) ).toContainElement(
			screen.getByText( /^Read / )
		);
	} );
} );

it( 'links each sent chat mention to its selected chat even when titles match', () => {
	const onOpenChat = vi.fn();
	renderConversation(
		loadedSession( [
			promptEntry( 'Compare @[Colors](chat:first) with @[Colors](chat:second).' ),
		] ),
		{ onOpenChat }
	);
	const links = screen.getAllByRole( 'link', { name: 'Colors' } );
	expect( links[ 0 ] ).toHaveAttribute( 'href', '/sessions/first' );
	expect( links[ 1 ] ).toHaveAttribute( 'href', '/sessions/second' );
	expect( links[ 0 ].parentElement ).toHaveTextContent( 'Compare Colors with Colors.' );
	fireEvent.click( links[ 1 ] );
	expect( onOpenChat ).toHaveBeenCalledWith( 'second' );
} );
