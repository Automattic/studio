import { composerText, setComposerText } from '@/test/composer-input';

import { validateStudioVisualAnnotations } from '@studio/agent/protocol/visual-annotations';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { changeAnnotation, pickAnnotation, stageAnnotations } from '@/features/annotations';
import { clearComposerDrafts } from '@/features/composer';
import { deferred } from '@/test/deferred';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { modelChangeEntry, promptEntry } from '@/test/session-entries';
import type { AgentRunEvent, ChatQueue, SessionEntry } from '@/data/core';
import type { FakeConnector } from '@/test/fake-connector';

const COMPOSER = { name: 'Message WordPress Studio' };

function emitRun( connector: FakeConnector, event: AgentRunEvent[ 'event' ] ) {
	act( () =>
		connector.emit( 'onAgentEvent', { sessionId: 'queue-chat', runId: 'queue-run', event } )
	);
}

beforeEach( () => {
	localStorage.clear();
	clearComposerDrafts();
	Object.defineProperty( HTMLElement.prototype, 'scrollIntoView', {
		configurable: true,
		value: vi.fn(),
	} );
} );

it( 'keeps an image-only message captionless through queueing, editing, and submission', async () => {
	const { connector, input } = await setupQueue();
	fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
		target: { files: [ new File( [ 'image' ], 'only.png', { type: 'image/png' } ) ] },
	} );
	await screen.findByRole( 'button', { name: 'Preview only.png' } );
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( within( queue ).getByTitle( 'only.png' ) ).toBeVisible();
	expect( screen.queryByText( 'Please review the attached files.' ) ).not.toBeInTheDocument();
	const preview = within( queue ).getByRole( 'button', { name: 'Preview only.png' } );
	fireEvent.click( preview );
	await waitFor( () => expect( screen.getByRole( 'img', { name: 'only.png' } ) ).toBeVisible() );
	fireEvent.click( preview );
	await waitFor( () =>
		expect( screen.queryByRole( 'img', { name: 'only.png' } ) ).not.toBeInTheDocument()
	);
	fireEvent.click( within( queue ).getByRole( 'button', { name: 'Edit queued message' } ) );
	expect( composerText( input ) ).toBe( '' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	expect( connector.continueSession ).toHaveBeenCalledWith(
		'queue-chat',
		'Please review the attached files.',
		expect.objectContaining( {
			displayMessage: '',
			images: [ expect.objectContaining( { name: 'only.png' } ) ],
		} )
	);
	expect( await screen.findByRole( 'img', { name: 'only.png' } ) ).toBeVisible();
	expect( screen.queryByText( 'Please review the attached files.' ) ).not.toBeInTheDocument();
} );

async function setupQueue( {
	chatQueues = [],
	entries = [ modelChangeEntry( 'balanced' ) ],
	autoMode = false,
	sessionConfirmations = true,
}: {
	chatQueues?: ChatQueue[];
	entries?: SessionEntry[];
	autoMode?: boolean;
	sessionConfirmations?: boolean;
} = {} ) {
	const site = makeSite( { id: 'one', path: '/sites/my-site' } );
	const connector = createFakeConnector(
		{
			sites: [ site ],
			preferences: { agentAutoMode: autoMode },
			chatQueues,
			sessions: [
				{
					summary: makeSession( {
						id: 'queue-chat',
						title: 'Queued conversation',
						ownerSiteId: 'one',
						ownerSitePath: site.path,
					} ),
					entries,
				},
			],
		},
		{ capabilities: { sessionConfirmations }, getFilePath: async () => '/tmp/notes.txt' }
	);
	renderApp( { connector, path: '/sessions/queue-chat' } );
	await screen.findByRole( 'button', { name: 'Site menu' } );
	const input = await screen.findByRole( 'combobox', COMPOSER );
	await waitFor( () => expect( input ).toBeEnabled() );
	return { connector, input };
}

it( 'sends a message held behind a run whose end was never reported', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	connector.getActiveAgentRuns.mockResolvedValue( [] );
	setComposerText( input, 'Are you still there?' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'queue-chat',
			'Are you still there?',
			expect.anything()
		)
	);
} );

it( 'ends a run the agent no longer has when it is stopped', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	setComposerText( input, 'Next change' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	connector.getActiveAgentRuns.mockResolvedValue( [] );
	fireEvent.click( screen.getByRole( 'button', { name: 'Stop response' } ) );
	fireEvent.click( await within( queue ).findByRole( 'button', { name: 'Resume' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'queue-chat',
			'Next change',
			expect.anything()
		)
	);
} );

it( 'saves the queue for the next window and clears it once sent', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	setComposerText( input, 'Keep me' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
	await waitFor( () =>
		expect( connector.state.chatQueues ).toEqual( [
			expect.objectContaining( {
				sessionId: 'queue-chat',
				messages: [ expect.objectContaining( { prompt: 'Keep me' } ) ],
			} ),
		] )
	);

	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	await waitFor( () => expect( connector.state.chatQueues ).toEqual( [] ) );
} );

it( 'brings back a saved queue paused, without the messages already sent', async () => {
	const sent = promptEntry( 'Sent before closing' );
	Object.assign( sent, { data: { ...( sent as { data: object } ).data, inputId: 'sent' } } );
	const { connector } = await setupQueue( {
		entries: [ modelChangeEntry( 'balanced' ), sent ],
		chatQueues: [
			{
				sessionId: 'queue-chat',
				messages: [
					{ id: 'sent', prompt: 'Sent before closing' },
					{ id: 'waiting', prompt: 'Still waiting' },
				],
			},
		],
	} );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( within( queue ).getByText( 'Paused' ) ).toBeVisible();
	expect( connector.continueSession ).not.toHaveBeenCalled();

	fireEvent.click( within( queue ).getByRole( 'button', { name: 'Resume' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	expect( connector.continueSession ).toHaveBeenCalledWith(
		'queue-chat',
		'Still waiting',
		expect.anything()
	);
} );

it( 'leaves the question open when queueing behind another message', async () => {
	const { connector, input } = await setupQueue();
	const timestamp = new Date().toISOString();
	emitRun( connector, { type: 'run.started', timestamp } );
	setComposerText( input, 'First follow-up' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( within( queue ).getByText( 'First follow-up' ) ).toBeVisible();

	emitRun( connector, {
		type: 'question.asked',
		timestamp,
		questions: [ { question: 'Which layout?', options: [ { label: 'Grid', description: '' } ] } ],
	} );
	const question = await screen.findByRole( 'group', { name: 'Which layout?' } );

	setComposerText( input, 'Second follow-up' );
	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) )
	);

	expect( within( queue ).getAllByRole( 'listitem' ) ).toEqual( [
		within( queue ).getByText( 'First follow-up' ).closest( 'li' ),
		within( queue ).getByText( 'Second follow-up' ).closest( 'li' ),
	] );
	expect( question ).toBeVisible();
	expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
	expect( connector.continueSession ).not.toHaveBeenCalled();
	expect( connector.interruptAgentRun ).not.toHaveBeenCalled();

	fireEvent.click( within( question ).getByRole( 'radio', { name: 'Grid' } ) );
	expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'queue-run', {
		'Which layout?': 'Grid',
	} );
} );

it( 'keeps a failed send available for retry alongside a newer draft and restores the answers', async () => {
	const { connector, input } = await setupQueue();
	const dismissal = deferred< void >();
	connector.answerAgentQuestion.mockReturnValueOnce( dismissal.promise );
	const timestamp = new Date().toISOString();
	emitRun( connector, { type: 'run.started', timestamp } );
	emitRun( connector, {
		type: 'question.asked',
		timestamp,
		questions: [
			{ question: 'Which color?', options: [ { label: 'Blue', description: '' } ] },
			{ question: 'Which layout?', options: [ { label: 'Grid', description: '' } ] },
		],
	} );
	fireEvent.click( await screen.findByRole( 'radio', { name: 'Blue' } ) );
	setComposerText( input, 'Change the footer' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
	expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
	setComposerText( input, 'New draft' );
	fireEvent.click( screen.getByRole( 'radio', { name: 'Grid' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send answers' } ) );
	await act( async () => dismissal.reject( new Error( 'Disconnected' ) ) );
	expect(
		within( screen.getByRole( 'region', { name: 'Queued messages' } ) ).getByText(
			'Change the footer'
		)
	).toBeVisible();
	fireEvent.click( await screen.findByRole( 'button', { name: 'Send answers' } ) );
	expect( connector.answerAgentQuestion ).toHaveBeenLastCalledWith( 'queue-run', {
		'Which color?': 'Blue',
		'Which layout?': 'Grid',
	} );
	expect( composerText( input ) ).toBe( 'New draft' );
} );

it.each( [
	{ platform: 'MacIntel', modifier: { metaKey: true } },
	{ platform: 'Win32', modifier: { ctrlKey: true } },
] )(
	'keeps Enter queued and uses modified Enter to steer on $platform',
	async ( { platform, modifier } ) => {
		vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( platform );
		const { connector, input } = await setupQueue();
		emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
		expect( input ).toHaveAttribute(
			'aria-keyshortcuts',
			platform === 'MacIntel' ? 'Meta+Enter' : 'Control+Enter'
		);
		setComposerText( input, 'A later change' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
		expect( within( queue ).getByText( 'A later change' ) ).toBeVisible();
		expect( connector.steerAgentRun ).not.toHaveBeenCalled();
		await waitFor( () => expect( composerText( input ) ).toBe( '' ) );
		setComposerText( input, 'A correction for this task' );
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'context' ], 'notes.txt', { type: 'text/plain' } ) ] },
		} );
		await screen.findByRole( 'button', { name: 'Preview notes.txt' } );
		fireEvent.keyDown( input, { key: 'Enter', ...modifier, shiftKey: true } );
		fireEvent.keyDown( input, { key: 'Enter', ...modifier, isComposing: true } );
		expect( connector.steerAgentRun ).not.toHaveBeenCalled();
		fireEvent.keyDown( input, { key: 'Enter', ...modifier } );
		await waitFor( () => expect( connector.steerAgentRun ).toHaveBeenCalledOnce() );
		expect( connector.steerAgentRun ).toHaveBeenCalledWith(
			'queue-run',
			expect.any( String ),
			expect.objectContaining( {
				prompt: 'A correction for this task',
				delivery: 'steer',
				files: [ expect.objectContaining( { name: 'notes.txt' } ) ],
			} )
		);
		expect( connector.continueSession ).not.toHaveBeenCalled();
		expect( within( queue ).getByText( 'A later change' ) ).toBeVisible();
		const id = connector.steerAgentRun.mock.calls[ 0 ][ 1 ];
		emitRun( connector, {
			type: 'steer.result',
			timestamp: new Date().toISOString(),
			id,
			delivered: true,
			prompt: { source: 'steer', text: 'A correction for this task' },
		} );
		expect(
			await screen.findByText( 'A correction for this task', { exact: true } )
		).toBeVisible();
		expect( within( queue ).queryByText( 'A correction for this task' ) ).not.toBeInTheDocument();
	}
);

it.each( [ false, true ] )(
	'preserves grouped annotations when removing their image: %s',
	async ( removeImage ) => {
		vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( 'MacIntel' );
		const { connector, input } = await setupQueue();
		act( () => {
			const heading = pickAnnotation(
				'one',
				{ tag: 'h1', path: '/' },
				{
					images: [
						{
							id: 'heading-image',
							kind: 'image',
							name: 'heading.png',
							mimeType: 'image/png',
							size: 1,
							dataBase64: 'eA==',
						},
					],
				}
			)!;
			changeAnnotation( 'one', heading, { comment: 'Make the heading shorter' } );
			stageAnnotations( 'one', [ heading ] );
			const navigation = pickAnnotation( 'one', { tag: 'nav', path: '/' } )!;
			changeAnnotation( 'one', navigation, { comment: 'Keep the navigation on one line.' } );
			stageAnnotations( 'one' );
		} );
		emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
		setComposerText( input, removeImage ? '' : 'Make the heading shorter.' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
		const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
		expect( within( queue ).getAllByRole( 'listitem' ) ).toHaveLength( 1 );
		expect(
			within( queue ).getByText(
				removeImage
					? 'Make the heading shorter · Keep the navigation on one line.'
					: 'Make the heading shorter. · Keep the navigation on one line.',
				{
					exact: true,
				}
			)
		).toBeVisible();
		expect(
			within( queue ).queryByText( /<h1>|<nav>|annotations submitted/ )
		).not.toBeInTheDocument();
		expect( within( queue ).getByRole( 'button', { name: 'Preview heading.png' } ) ).toBeVisible();
		fireEvent.click( within( queue ).getByRole( 'button', { name: 'Edit queued message' } ) );
		expect( composerText( input ) ).toBe( removeImage ? '' : 'Make the heading shorter.' );
		if ( removeImage )
			fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
		if ( ! removeImage ) setComposerText( input, 'Use friendlier words.' );
		expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeEnabled();
		fireEvent.keyDown( input, { key: 'Enter', metaKey: true } );
		expect( within( queue ).getAllByRole( 'listitem' ) ).toHaveLength( 1 );
		expect( connector.steerAgentRun ).not.toHaveBeenCalled();
		fireEvent.click( within( queue ).getByRole( 'button', { name: 'Steer' } ) );
		await waitFor( () =>
			expect( connector.steerAgentRun ).toHaveBeenCalledWith(
				'queue-run',
				expect.any( String ),
				expect.objectContaining( {
					visualAnnotations: [
						...( removeImage
							? []
							: [ expect.objectContaining( { comment: 'Use friendlier words.' } ) ] ),
						expect.objectContaining( { comment: 'Make the heading shorter', tag: 'h1' } ),
						expect.objectContaining( { comment: 'Keep the navigation on one line.', tag: 'nav' } ),
					],
					images: removeImage ? [] : [ expect.objectContaining( { id: 'heading-image' } ) ],
				} )
			)
		);
		const payload = connector.steerAgentRun.mock.calls[ 0 ][ 2 ];
		expect( payload.prompt.includes( 'Attached images (in attachment order): 1' ) ).toBe(
			! removeImage
		);
		expect( () =>
			validateStudioVisualAnnotations( payload.visualAnnotations, payload.images )
		).not.toThrow();
	}
);

it( 'makes room for the lifted queue row and keeps it inside the queue', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	for ( const message of [ 'First change', 'Second change' ] ) {
		setComposerText( input, message );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( composerText( input ) ).toBe( '' ) );
	}

	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	const rows = () => within( queue ).getAllByRole( 'listitem' );
	const [ first, second ] = rows();
	const listBounds = vi
		.spyOn( within( queue ).getByRole( 'list' ), 'getBoundingClientRect' )
		.mockReturnValue( new DOMRect( 0, 0, 300, 65 ) );
	vi.spyOn( first, 'getBoundingClientRect' ).mockReturnValue( new DOMRect( 0, 0, 300, 32 ) );
	vi.spyOn( second, 'getBoundingClientRect' ).mockReturnValue( new DOMRect( 0, 33, 300, 32 ) );
	const grip = within( second ).getByRole( 'button', { name: 'Reorder queued message 2' } );
	const pointer = ( type: string, clientY: number ) =>
		new MouseEvent( type, { bubbles: true, cancelable: true, clientY } );

	fireEvent( grip, pointer( 'pointerdown', 49 ) );
	fireEvent( window, pointer( 'pointermove', 8 ) );
	expect( rows() ).toEqual( [ second, first ] );
	expect( document.querySelector( '[data-reorder-preview]' ) ).toHaveTextContent( 'Second change' );
	fireEvent.keyDown( window, { key: 'Escape' } );
	expect( rows() ).toEqual( [ first, second ] );

	fireEvent( grip, pointer( 'pointerdown', 49 ) );
	fireEvent( window, pointer( 'pointermove', 8 ) );
	setComposerText( input, 'Third change' );
	fireEvent.keyDown( input, { key: 'Enter' } );
	await within( queue ).findByText( 'Third change' );
	const third = rows()[ 2 ];
	expect( rows() ).toEqual( [ first, second, third ] );
	expect( document.querySelector( '[data-reorder-preview]' ) ).toBeNull();
	listBounds.mockReturnValue( new DOMRect( 0, 0, 300, 98 ) );
	vi.spyOn( third, 'getBoundingClientRect' ).mockReturnValue( new DOMRect( 0, 66, 300, 32 ) );

	fireEvent( within( second ).getByText( 'Second change' ), pointer( 'pointerdown', 49 ) );
	fireEvent( window, pointer( 'pointermove', 150 ) );
	const preview = document.querySelector< HTMLElement >( '[data-reorder-preview]' );
	expect( preview?.style.translate ).toBe( '0 66px' );
	fireEvent( window, pointer( 'pointermove', -50 ) );
	expect( preview?.style.translate ).toBe( '0 0px' );
	fireEvent( window, pointer( 'pointerup', -50 ) );
	expect( rows() ).toEqual( [ second, first, third ] );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'queue-chat',
			'Second change',
			expect.anything()
		)
	);
} );

it( 'uses the Stop button to resume a held queue after adding a draft', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	setComposerText( input, 'Next change' );
	fireEvent.keyDown( input, { key: 'Enter' } );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( within( queue ).getByText( 'Next change' ) ).toBeVisible();
	expect( within( queue ).queryByText( 'Queued' ) ).not.toBeInTheDocument();
	const stop = await screen.findByRole( 'button', { name: 'Stop response' } );
	await userEvent.click( stop );
	await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalledOnce() );
	expect( screen.getByRole( 'button', { name: 'Force stop' } ) ).toBe( stop );
	expect( screen.queryByRole( 'button', { name: 'Resume queue' } ) ).not.toBeInTheDocument();

	emitRun( connector, { type: 'run.interrupted', timestamp: new Date().toISOString() } );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	const resume = screen.getByRole( 'button', { name: 'Resume queue' } );
	expect( within( queue ).getByText( 'Paused' ).closest( '[role="status"]' ) ).toBeVisible();
	expect( resume ).toBe( stop );
	expect( resume ).toHaveFocus();
	expect( connector.continueSession ).not.toHaveBeenCalled();

	setComposerText( input, 'Check mobile spacing too' );
	expect( resume ).not.toBeInTheDocument();
	expect( within( queue ).getByRole( 'button', { name: 'Resume' } ) ).toBeVisible();
	expect( within( queue ).queryByText( 'Check mobile spacing too' ) ).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'button', { name: 'Add to queue' } ) );
	expect( within( queue ).getAllByRole( 'listitem' )[ 1 ] ).toHaveTextContent(
		'Check mobile spacing too'
	);
	expect( connector.continueSession ).not.toHaveBeenCalled();
	fireEvent.click( await screen.findByRole( 'button', { name: 'Resume queue' } ) );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledWith(
			'queue-chat',
			'Next change',
			expect.anything()
		)
	);
	expect( within( queue ).getByText( 'Check mobile spacing too' ) ).toBeVisible();
} );

it( 'explains a failed delivery and retries from the composer', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	for ( const message of [ 'Next change', 'Check mobile spacing too' ] ) {
		setComposerText( input, message );
		await act( async () => fireEvent.keyDown( input, { key: 'Enter' } ) );
	}
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( within( queue ).queryByText( 'Queued' ) ).not.toBeInTheDocument();
	connector.continueSession.mockRejectedValueOnce( new Error( 'Disconnected' ) );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	const failed = await within( queue ).findByText( 'Couldn’t send' );
	expect( failed.closest( '[role="status"]' ) ).toBeVisible();
	expect( within( queue ).getByText( 'Next change' ) ).toBeVisible();
	expect(
		within( queue ).queryByRole( 'button', { name: 'Retry queue' } )
	).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'button', { name: 'Retry queue' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
	expect( connector.continueSession ).toHaveBeenLastCalledWith(
		'queue-chat',
		'Next change',
		expect.anything()
	);
} );

it( 'does not carry an empty queue’s Stop state into later messages', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Stop response' } ) );
	await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalledOnce() );
	emitRun( connector, { type: 'run.interrupted', timestamp: new Date().toISOString() } );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	setComposerText( input, 'A fresh follow-up' );
	fireEvent.keyDown( input, { key: 'Enter' } );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( within( queue ).getByText( 'A fresh follow-up' ) ).toBeVisible();
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
} );

it( 'keeps the message readable and in place while an explicitly chosen Steer is being sent', async () => {
	const { connector, input } = await setupQueue();
	connector.steerAgentRun.mockReturnValue( new Promise( () => {} ) );
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	setComposerText( input, 'Make the heading shorter' );
	fireEvent.keyDown( input, { key: 'Enter' } );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	setComposerText( input, 'Check mobile afterwards' );
	fireEvent.keyDown( input, { key: 'Enter' } );
	fireEvent.click(
		within( within( queue ).getAllByRole( 'listitem' )[ 0 ] ).getByRole( 'button', {
			name: 'Steer',
		} )
	);
	expect( await within( queue ).findByRole( 'status', { name: 'Sending message' } ) ).toBeVisible();
	expect( within( queue ).getAllByRole( 'listitem' )[ 0 ] ).toHaveTextContent(
		'Make the heading shorter'
	);
	expect( within( queue ).getByText( 'Check mobile afterwards' ) ).toBeVisible();
} );

it( 'keeps failed and pending attachments with the original draft during a queue edit', async () => {
	const { connector, input } = await setupQueue( {
		chatQueues: [
			{ sessionId: 'queue-chat', messages: [ { id: 'earlier', prompt: 'Original request' } ] },
		],
	} );
	const pending = deferred< string >();
	connector.getFilePath
		.mockRejectedValueOnce( new Error( 'Offline' ) )
		.mockReturnValueOnce( pending.promise );
	setComposerText( input, 'Separate draft' );
	fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
		target: {
			files: [ 'retry.txt', 'wait.txt' ].map(
				( name ) => new File( [ 'file' ], name, { type: 'text/plain' } )
			),
		},
	} );
	await screen.findByText( 'This file could not be attached' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Edit queued message' } ) );
	await act( async () => pending.resolve( '/tmp/wait.txt' ) );
	expect( screen.queryByText( 'wait.txt' ) ).not.toBeInTheDocument();
	setComposerText( input, 'Revised request' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await screen.findByText( 'Revised request' );
	expect( composerText( input ) ).toBe( 'Separate draft' );
	expect( screen.getByText( 'retry.txt' ) ).toBeVisible();
	expect( await screen.findByRole( 'button', { name: 'Preview wait.txt' } ) ).toBeVisible();
	fireEvent.keyDown( input, { key: 'Enter' } );
	expect( composerText( input ) ).toBe( 'Separate draft' );
	expect( connector.continueSession ).not.toHaveBeenCalled();
} );

it( 'edits a queued message in the composer, holds delivery until save, and restores the draft', async () => {
	const { connector, input } = await setupQueue();
	fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
		target: { files: [ new File( [ 'twelve bytes' ], 'notes.txt', { type: 'text/plain' } ) ] },
	} );
	await screen.findByRole( 'button', { name: 'Preview notes.txt' } );
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	setComposerText( input, 'Original follow-up' );
	fireEvent.keyDown( input, { key: 'Enter' } );
	await screen.findByRole( 'button', { name: 'Edit queued message' } );

	setComposerText( input, 'Keep this separate draft' );
	fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
		target: { files: [ new File( [ 'draft attachment' ], 'draft.txt', { type: 'text/plain' } ) ] },
	} );
	await screen.findByRole( 'button', { name: 'Preview draft.txt' } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Edit queued message' } ) );
	expect( screen.getByRole( 'combobox', COMPOSER ) ).toBe( input );
	expect( composerText( input ) ).toBe( 'Original follow-up' );
	expect( screen.queryByText( 'draft.txt' ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'Model' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'Stop response' } ) ).not.toBeInTheDocument();
	expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Cancel' } ) ).toBeVisible();
	setComposerText( input, 'Discard this edit' );
	fireEvent.keyDown( input, { key: 'Escape' } );
	expect( composerText( input ) ).toBe( 'Keep this separate draft' );
	expect( screen.getByText( 'draft.txt' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Model' } ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Queue message' } ) ).toBeVisible();
	expect( connector.interruptAgentRun ).not.toHaveBeenCalled();
	fireEvent.click( screen.getByRole( 'button', { name: 'Edit queued message' } ) );
	expect( composerText( input ) ).toBe( 'Original follow-up' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
	expect( composerText( input ) ).toBe( 'Keep this separate draft' );
	await userEvent.click( screen.getByRole( 'button', { name: 'Edit queued message' } ) );
	await waitFor( () => expect( input ).toHaveFocus() );
	setComposerText( input, 'Revised follow-up' );
	expect( connector.continueSession ).not.toHaveBeenCalled();
	connector.continueSession.mockResolvedValue( { runId: 'revision-run' } );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	await screen.findByRole( 'button', { name: 'Save' } );
	expect( connector.continueSession ).not.toHaveBeenCalled();
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
	expect( composerText( input ) ).toBe( 'Keep this separate draft' );
	expect( screen.getByText( 'draft.txt' ) ).toBeVisible();
	expect( connector.continueSession ).toHaveBeenCalledWith(
		'queue-chat',
		'Revised follow-up',
		expect.objectContaining( {
			files: [
				expect.objectContaining( {
					name: 'notes.txt',
					path: '/tmp/notes.txt',
					size: 12,
					mimeType: 'text/plain',
				} ),
			],
		} )
	);
} );

it( 'dispatches the order chosen with the queue handles without changing the composer draft', async () => {
	const { connector, input } = await setupQueue();
	emitRun( connector, { type: 'run.started', timestamp: new Date().toISOString() } );
	for ( const prompt of [ 'First follow-up', 'Second follow-up', 'Third follow-up' ] ) {
		setComposerText( input, prompt );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( composerText( input ) ).toBe( '' ) );
	}
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	setComposerText( input, 'Keep this separate draft' );
	const handle = within( queue ).getByRole( 'button', { name: 'Reorder queued message 3' } );
	fireEvent.keyDown( handle, { key: 'ArrowUp' } );
	fireEvent.keyDown( handle, { key: 'ArrowUp' } );
	expect(
		within( within( queue ).getAllByRole( 'listitem' )[ 0 ] ).getByText( 'Third follow-up' )
	).toBeVisible();
	expect( composerText( input ) ).toBe( 'Keep this separate draft' );
	connector.continueSession.mockResolvedValue( { runId: 'next-run' } );
	emitRun( connector, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
	expect( connector.continueSession ).toHaveBeenCalledWith(
		'queue-chat',
		'Third follow-up',
		expect.any( Object )
	);
	expect( composerText( input ) ).toBe( 'Keep this separate draft' );
} );

it( 'queues an unrelated draft without skipping the first question', async () => {
	const { connector, input } = await setupQueue();
	const timestamp = new Date().toISOString();
	emitRun( connector, { type: 'run.started', timestamp } );
	emitRun( connector, {
		type: 'question.asked',
		timestamp,
		questions: [
			{
				question: 'Which layout?',
				options: [ { label: 'Grid', description: 'Use two columns.' } ],
			},
		],
	} );
	await screen.findByRole( 'radio', { name: /Grid/ } );
	setComposerText( input, 'Change the footer too.' );
	await act( async () => fireEvent.keyDown( input, { key: 'Enter' } ) );
	expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
	expect( screen.getByRole( 'radio', { name: /Grid/ } ) ).toBeEnabled();
	expect(
		within( screen.getByRole( 'region', { name: 'Queued messages' } ) ).getByText(
			'Change the footer too.'
		)
	).toBeVisible();
} );

it( 'starts a repeated batch on the first question and keeps the old answers read-only', async () => {
	const { connector } = await setupQueue();
	const timestamp = new Date().toISOString();
	emitRun( connector, { type: 'run.started', timestamp } );
	const ask = ( questionRequestId: string ) =>
		emitRun( connector, {
			type: 'question.asked',
			timestamp,
			questionRequestId,
			questions: [
				{ question: 'Which color?', options: [ { label: 'Blue', description: '' } ] },
				{ question: 'Which layout?', options: [ { label: 'Grid', description: '' } ] },
			],
		} );
	ask( 'first' );
	fireEvent.click( await screen.findByRole( 'radio', { name: 'Blue' } ) );
	fireEvent.click( screen.getByRole( 'radio', { name: 'Grid' } ) );
	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Send answers' } ) )
	);
	expect( connector.answerAgentQuestion ).toHaveBeenCalledWith(
		'queue-run',
		{ 'Which color?': 'Blue', 'Which layout?': 'Grid' },
		'first'
	);
	ask( 'second' );
	expect( await screen.findByText( 'Question 1 of 2' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Send answers' } ) ).not.toBeInTheDocument();
	const choices = screen.getAllByRole( 'radio', { name: 'Blue' } );
	expect( choices ).toHaveLength( 2 );
	expect( choices[ 0 ] ).toBeDisabled();
	expect( choices[ 1 ] ).toBeEnabled();
} );

function requestApproval( connector: FakeConnector ) {
	const timestamp = new Date().toISOString();
	emitRun( connector, { type: 'run.started', timestamp } );
	emitRun( connector, {
		type: 'question.asked',
		timestamp,
		questions: [
			{
				question: 'Publish?',
				options: [
					{ label: 'Approve', description: '' },
					{ label: 'Decline', description: '' },
				],
				confirmation: { details: [ 'Replace the homepage.' ] },
			},
		],
	} );
}

const permission = { name: 'Switch this chat to “Approve for me”' };

it( 'changes only this chat after the host accepts a checked approval', async () => {
	const { connector } = await setupQueue();
	const sent = deferred< void >();
	connector.answerAgentQuestion.mockReturnValueOnce( sent.promise );
	requestApproval( connector );
	const checkbox = await screen.findByRole( 'checkbox', permission );
	expect( checkbox ).not.toBeChecked();
	expect( screen.getByRole( 'button', { name: 'Approve' } ) ).toBeVisible();
	expect( checkbox ).toHaveAccessibleDescription(
		'Only ask for actions detected as potentially unsafe.'
	);
	fireEvent.click( checkbox );
	expect( checkbox ).toBeChecked();
	fireEvent.click( screen.getByRole( 'button', { name: 'Approve for this chat' } ) );
	expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'queue-run', {
		'Publish?': 'Approve',
	} );
	expect( checkbox ).toHaveAttribute( 'aria-disabled', 'true' );
	expect( connector.updateSessionMetadata ).not.toHaveBeenCalledWith( 'queue-chat', {
		skipConfirmations: true,
	} );
	await act( async () => sent.resolve() );
	await waitFor( () =>
		expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'queue-chat', {
			skipConfirmations: true,
		} )
	);
	expect( ( await connector.getUserPreferences() ).agentAutoMode ).toBe( false );
	expect( screen.queryByRole( 'checkbox', permission ) ).not.toBeInTheDocument();
} );

it( 'keeps asking after a one-time approval', async () => {
	const { connector } = await setupQueue();
	requestApproval( connector );
	const checkbox = await screen.findByRole( 'checkbox', permission );
	fireEvent.click( checkbox );
	fireEvent.click( checkbox );
	fireEvent.click( screen.getByRole( 'button', { name: 'Approve' } ) );
	await screen.findByText( 'Approved' );
	expect( connector.updateSessionMetadata ).not.toHaveBeenCalledWith( 'queue-chat', {
		skipConfirmations: true,
	} );
} );

it.each( [ { autoMode: true }, { sessionConfirmations: false } ] )(
	'hides the permission change when unavailable or already enabled (%o)',
	async ( options ) => {
		const { connector } = await setupQueue( options );
		requestApproval( connector );
		await screen.findByRole( 'button', { name: 'Approve' } );
		expect( screen.queryByRole( 'checkbox', permission ) ).not.toBeInTheDocument();
	}
);

it( 'reports a permission save failure without resending the approval', async () => {
	const { connector } = await setupQueue();
	requestApproval( connector );
	fireEvent.click( await screen.findByRole( 'checkbox', permission ) );
	connector.updateSessionMetadata.mockRejectedValueOnce( new Error( 'Offline' ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Approve for this chat' } ) );
	expect( await screen.findByText( 'Couldn’t update site confirmations' ) ).toBeVisible();
	expect( connector.answerAgentQuestion ).toHaveBeenCalledOnce();
	expect( connector.state.sessions[ 0 ].summary.skipConfirmations ).toBeUndefined();
} );

it( 'keeps permissions unchanged after a failed approval and a checked decline', async () => {
	const { connector } = await setupQueue();
	requestApproval( connector );
	fireEvent.click( await screen.findByRole( 'checkbox', permission ) );
	connector.answerAgentQuestion.mockRejectedValueOnce( new Error( 'Offline' ) );
	fireEvent.click( await screen.findByRole( 'button', { name: /Approve/ } ) );
	await waitFor( () => expect( connector.answerAgentQuestion ).toHaveBeenCalledOnce() );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Decline' } ) );
	expect( connector.answerAgentQuestion ).toHaveBeenLastCalledWith( 'queue-run', {
		'Publish?': 'Decline',
	} );
	await screen.findByText( 'Declined' );
	expect( connector.updateSessionMetadata ).not.toHaveBeenCalledWith( 'queue-chat', {
		skipConfirmations: true,
	} );
} );

it( 'holds the steer in the queue until its transcript event and renders it just once', async () => {
	vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( 'MacIntel' );
	const { connector, input } = await setupQueue();
	const timestamp = new Date().toISOString();
	emitRun( connector, { type: 'run.started', timestamp } );
	connector.steerAgentRun.mockResolvedValue( true );
	setComposerText( input, 'Keep the hero' );
	expect( screen.queryByRole( 'button', { name: 'Steer' } ) ).not.toBeInTheDocument();
	fireEvent.keyDown( input, { key: 'Enter', metaKey: true } );
	const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
	expect( await within( queue ).findByText( 'Steering…' ) ).toBeVisible();
	const id = connector.steerAgentRun.mock.calls[ 0 ][ 1 ];
	const event = {
		type: 'steer.result' as const,
		timestamp,
		id,
		delivered: true,
		prompt: { source: 'steer' as const, text: 'Keep the hero' },
	};
	emitRun( connector, event );
	emitRun( connector, event );
	await waitFor( () =>
		expect( screen.queryByRole( 'region', { name: 'Queued messages' } ) ).not.toBeInTheDocument()
	);
	expect( await screen.findAllByText( 'Keep the hero' ) ).toHaveLength( 1 );
} );
