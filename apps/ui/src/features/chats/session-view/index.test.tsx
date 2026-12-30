import { STUDIO_ASSISTANT_QUOTA_OFFLINE } from '@studio/common/lib/studio-assistant-quota';
import { SKIPPED_QUESTION } from '@studio/agent/protocol/tools';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANT_QUOTA_QUERY_KEY } from '@/data/queries/use-assistant-quota';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { composerText, setComposerText } from '@/test/composer-input';
import { deferred } from '@/test/deferred';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { isScrolledAwayFromLatest, useAnchoredScroll } from './use-anchored-scroll';
import type { AgentRunEvent, SessionEntry } from '@/data/core';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';

const SITE = makeSite( { id: 'site-1', name: 'Demo' } );
const PATH = '/sessions/chat';
const COMPOSER = { name: 'Message WordPress Studio' };

function quota( overrides: Partial< StudioAssistantQuota > = {} ) {
	return {
		costUsage: 0,
		costCap: 500000,
		emailVerified: true,
		hasPaymentMethod: true,
		studioCodeAiHasAccess: true,
		studioCodeAiAccess: 'granted',
		allowanceRemaining: 100,
		purchasedRemaining: 0,
		...overrides,
	} as StudioAssistantQuota;
}

const prompt = ( text: string ) =>
	( {
		type: 'custom',
		id: `prompt-${ text }`,
		parentId: null,
		timestamp: '2026-06-05T12:00:00.000Z',
		customType: 'studio.user_prompt',
		data: { text, source: 'prompt' },
	} ) as SessionEntry;

function chatConnector( {
	entries = [],
	site = SITE,
	user = TEST_USER,
}: { entries?: SessionEntry[]; site?: typeof SITE; user?: typeof TEST_USER } = {} ) {
	const connector = createFakeConnector( {
		sites: [ site ],
		user,
		sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: site.id } ), entries } ],
	} );
	connector.getStudioAssistantQuota.mockResolvedValue( quota() );
	return connector;
}

const composer = () =>
	waitFor( () => expect( screen.getByRole( 'combobox', COMPOSER ) ).toBeVisible() );
const scroller = () => document.querySelector< HTMLDivElement >( '[data-chat-viewport]' )!;
const jumpButton = () => screen.getByRole( 'button', { name: 'Jump to latest' } );
const sleep = ( ms: number ) =>
	act( () => new Promise( ( resolve ) => setTimeout( resolve, ms ) ) );

function setScrollMetrics(
	node: HTMLElement,
	metrics: Partial< { scrollTop: number; scrollHeight: number; clientHeight: number } >
) {
	for ( const [ key, value ] of Object.entries( metrics ) ) {
		Object.defineProperty( node, key, { value, writable: true, configurable: true } );
	}
}

afterEach( () => {
	vi.restoreAllMocks();
} );

describe( 'SessionView loading', () => {
	it( 'shows an existing escaped site name consistently across the workspace', async () => {
		const site = makeSite( { name: 'Emma &amp; James' } );
		renderApp( { connector: chatConnector( { site } ), path: `/sites/${ site.id }/new` } );

		expect( await screen.findByRole( 'button', { name: 'Emma & James' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Site menu' } ) ).toHaveTextContent(
			'Emma & James'
		);
		await waitFor( () =>
			expect( screen.getByRole( 'combobox', COMPOSER ) ).toHaveAttribute(
				'aria-placeholder',
				'Work with Emma & James'
			)
		);
	} );

	it( 'redirects to the root instead of flashing the error when the chat is gone', async () => {
		const connector = chatConnector();
		connector.getSession.mockRejectedValue( new Error( 'Code session not found: chat' ) );
		const { history } = renderApp( { connector, path: PATH } );

		await waitFor( () => expect( history.location.pathname ).not.toBe( PATH ) );
		expect( screen.queryByText( 'This chat could not load.' ) ).not.toBeInTheDocument();
	} );

	it( 'offers a retry instead of leaving when the chat fails to load', async () => {
		const connector = chatConnector();
		const loadSession = connector.getSession.getMockImplementation()!;
		connector.getSession.mockRejectedValue( new Error( 'EACCES' ) );
		const { history } = renderApp( { connector, path: PATH } );

		await screen.findByRole( 'button', { name: 'Site menu' } );
		expect( await screen.findByText( 'This chat could not load.' ) ).toBeInTheDocument();
		connector.getSession.mockImplementation( loadSession );
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );

		await composer();
		expect( history.location.pathname ).toBe( PATH );
	} );

	it( 'stays on a chat that is still loading', async () => {
		const connector = chatConnector();
		connector.getSession.mockReturnValue( new Promise( () => {} ) );
		const { history } = renderApp( { connector, path: PATH } );

		await waitFor( () => expect( connector.getSession ).toHaveBeenCalled() );
		await sleep( 50 );
		expect( history.location.pathname ).toBe( PATH );
	} );
} );

describe( 'SessionView entitlement', () => {
	it.each( [
		{ case: 'a free account', email: TEST_USER.email, purchasedRemaining: 0, model: 'Fast' },
		{
			case: 'an Automattician',
			email: 'someone@automattic.com',
			purchasedRemaining: 0,
			model: 'Balanced',
		},
		{
			case: 'purchased credits',
			email: TEST_USER.email,
			purchasedRemaining: 1000,
			model: 'Balanced',
		},
		{
			case: 'spent purchased credits',
			email: TEST_USER.email,
			purchasedRemaining: 0,
			purchasedAtTopUp: 500000,
			model: 'Balanced',
		},
	] )(
		'starts a chat for $case on $model',
		async ( { email, purchasedRemaining, purchasedAtTopUp, model } ) => {
			const connector = chatConnector( { user: { ...TEST_USER, email } } );
			connector.getStudioAssistantQuota.mockResolvedValue(
				quota( { purchasedRemaining, purchasedAtTopUp } )
			);
			renderApp( { connector, path: PATH } );

			await composer();
			await waitFor( () =>
				expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveTextContent( model )
			);
		}
	);

	it( 'reads an unreachable WordPress.com as offline, settles on the composer and retries', async () => {
		const connector = chatConnector();
		connector.getStudioAssistantQuota.mockRejectedValue(
			new Error( STUDIO_ASSISTANT_QUOTA_OFFLINE )
		);
		renderApp( { connector, path: PATH } );

		const alert = await screen.findByRole( 'alert' );
		expect( alert ).toHaveTextContent( 'You’re offline.' );
		await composer();
		await sleep( 50 );
		expect( connector.getStudioAssistantQuota ).toHaveBeenCalledOnce();

		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Retry' } ) );
		await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalledTimes( 2 ) );
	} );

	it.each( [
		{
			error: STUDIO_ASSISTANT_QUOTA_OFFLINE,
			notice: 'You’re offline.',
		},
		{ error: 'Unauthorized', notice: 'AI usage is currently unavailable.' },
	] )(
		'keeps the composer and its notice while a failed quota request ($error) is retried',
		async ( { error, notice } ) => {
			const connector = chatConnector();
			connector.getStudioAssistantQuota.mockRejectedValue( new Error( error ) );
			const { queryClient } = renderApp( { connector, path: PATH } );
			expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( notice );

			connector.getStudioAssistantQuota.mockReturnValue( new Promise( () => {} ) );
			void queryClient.refetchQueries( { queryKey: ASSISTANT_QUOTA_QUERY_KEY } );
			await sleep( 50 );

			expect( screen.getByRole( 'combobox', COMPOSER ) ).toBeInTheDocument();
			expect( screen.getByRole( 'alert' ) ).toHaveTextContent( notice );
		}
	);

	it( 'keeps a chat on screen when the account and its quota load after it', async () => {
		const connector = chatConnector();
		const account = deferred< typeof TEST_USER >();
		connector.getAuthUser.mockReturnValue( account.promise );
		connector.getStudioAssistantQuota.mockReturnValue( new Promise( () => {} ) );
		renderApp( { connector, path: PATH } );
		await composer();
		const shown = screen.getByRole( 'combobox', COMPOSER );

		account.resolve( TEST_USER );
		await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );

		expect( shown ).toBeVisible();
	} );
} );

describe( 'SessionView scrolling', () => {
	it.each( [
		{ end: 'turn.completed', readingHistory: false },
		{ end: 'turn.completed', readingHistory: true },
		{ end: 'Stop', readingHistory: false },
		{ end: 'Stop', readingHistory: true },
	] )(
		'keeps the reading position on $end (reading history: $readingHistory)',
		async ( { end, readingHistory } ) => {
			const contentResizes = new Set< () => void >();
			class ContentResizeObserver extends ResizeObserver {
				private readonly notify: () => void;
				constructor( resize: ResizeObserverCallback ) {
					super( resize );
					this.notify = () => resize( [], this );
				}
				observe( target: Element ) {
					if ( target.matches( '[data-chat-viewport] > :has(> [data-chat-transcript])' ) ) {
						contentResizes.add( this.notify );
					}
				}
				disconnect() {
					contentResizes.delete( this.notify );
				}
			}
			vi.spyOn( window, 'ResizeObserver' ).mockImplementation( ContentResizeObserver );

			const connector = chatConnector( { entries: [ prompt( 'Earlier message' ) ] } );
			connector.continueSession.mockResolvedValue( { runId: 'test-run' } );
			renderApp( { connector, path: PATH } );
			await composer();
			const node = scroller();
			// jsdom has no layout or native scroll clamping.
			setScrollMetrics( node, { clientHeight: 400, scrollHeight: 1000 } );
			let position = 0;
			const bottom = () => node.scrollHeight - node.clientHeight;
			Object.defineProperty( node, 'scrollTop', {
				get: () => {
					position = Math.min( position, bottom() );
					return position;
				},
				set: ( top: number ) => {
					position = Math.min( Math.max( top, 0 ), bottom() );
				},
			} );

			node.scrollTop = readingHistory ? 200 : bottom();
			fireEvent.scroll( node );
			function expectReadingPosition() {
				expect( node.scrollTop ).toBe( readingHistory ? 200 : bottom() );
				if ( readingHistory ) {
					expect( jumpButton() ).toHaveAttribute( 'data-visible' );
				} else {
					expect( jumpButton() ).not.toHaveAttribute( 'data-visible' );
				}
			}

			setScrollMetrics( node, { scrollHeight: 1100 } );
			setComposerText( screen.getByRole( 'combobox', COMPOSER ), 'Next question' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await screen.findByRole( 'button', { name: 'Stop response' } );
			expectReadingPosition();

			if ( end === 'Stop' ) {
				fireEvent.click( screen.getByRole( 'button', { name: 'Stop response' } ) );
				await waitFor( () =>
					expect( connector.interruptAgentRun ).toHaveBeenCalledWith( 'test-run' )
				);
			} else {
				act( () =>
					connector.emit( 'onAgentEvent', {
						sessionId: 'chat',
						runId: 'test-run',
						event: {
							type: 'turn.completed',
							sessionId: 'chat',
							status: 'success',
							timestamp: new Date().toISOString(),
						},
					} )
				);
			}
			await waitFor( () => expect( jumpButton() ).not.toHaveAttribute( 'data-running' ) );
			const resizeContent = () => act( () => contentResizes.forEach( ( resize ) => resize() ) );
			resizeContent();
			expectReadingPosition();

			// Late content can still resize the wrapper before the agent process exits.
			setScrollMetrics( node, { scrollHeight: node.scrollHeight + 120 } );
			resizeContent();
			expectReadingPosition();
		}
	);

	it( 'shows Jump to latest only while scrolled away and scrolls down on click', async () => {
		renderApp( { connector: chatConnector(), path: PATH } );
		await composer();
		const node = scroller();
		expect( jumpButton() ).not.toHaveAttribute( 'data-visible' );

		setScrollMetrics( node, { scrollTop: 100, scrollHeight: 1000, clientHeight: 400 } );
		fireEvent.scroll( node );
		await waitFor( () => expect( jumpButton() ).toHaveAttribute( 'data-visible' ) );

		node.scrollTo = vi.fn();
		fireEvent.click( jumpButton() );
		expect( node.scrollTo ).toHaveBeenCalledWith( { top: 1000, behavior: 'smooth' } );
		expect( jumpButton() ).not.toHaveAttribute( 'data-visible' );

		setScrollMetrics( node, { scrollTop: 300 } );
		fireEvent.scroll( node );
		expect( jumpButton() ).not.toHaveAttribute( 'data-visible' );
	} );

	it( 'keeps the Jump to latest spinner mounted for its exit when work finishes', async () => {
		const connector = chatConnector();
		renderApp( { connector, path: PATH } );
		await composer();
		expect( jumpButton() ).not.toHaveAttribute( 'data-running' );
		act( () =>
			connector.emit( 'onAgentEvent', {
				sessionId: 'chat',
				runId: 'test-run',
				event: { type: 'run.started', timestamp: new Date().toISOString() },
			} )
		);
		await waitFor( () => expect( jumpButton() ).toHaveAttribute( 'data-running' ) );
		const spinner = within( jumpButton() ).getByRole( 'status', { hidden: true } );
		act( () =>
			connector.emit( 'onAgentEvent', {
				sessionId: 'chat',
				runId: 'test-run',
				event: {
					type: 'run.exited',
					timestamp: new Date().toISOString(),
					status: 'success',
					code: 0,
				},
			} )
		);
		await waitFor( () => expect( jumpButton() ).not.toHaveAttribute( 'data-running' ) );
		expect( jumpButton() ).toContainElement( spinner );
	} );

	it( 'wires the scroller when the chat loads before the entitlement check resolves', async () => {
		vi.spyOn( HTMLElement.prototype, 'scrollHeight', 'get' ).mockReturnValue( 1000 );
		vi.spyOn( HTMLElement.prototype, 'clientHeight', 'get' ).mockReturnValue( 400 );
		let resolveQuota!: ( value: StudioAssistantQuota ) => void;
		const connector = chatConnector();
		connector.getStudioAssistantQuota.mockReturnValue(
			new Promise( ( resolve ) => {
				resolveQuota = resolve;
			} )
		);
		const { queryClient } = renderApp( { connector, path: PATH } );
		await waitFor( () =>
			expect( queryClient.getQueryData( [ ...SESSIONS_QUERY_KEY, 'chat' ] ) ).toBeDefined()
		);
		expect( screen.queryByRole( 'combobox', COMPOSER ) ).not.toBeInTheDocument();

		await act( async () => resolveQuota( quota() ) );
		await composer();
		const node = scroller();
		expect( node.scrollTop ).toBe( 1000 );

		node.scrollTop = 100;
		fireEvent.scroll( node );
		await waitFor( () => expect( jumpButton() ).toHaveAttribute( 'data-visible' ) );
	} );
} );

describe( 'First turn', () => {
	it( 'keeps the site composer docked when the preview panel closes', async () => {
		const connector = chatConnector( { site: { ...SITE, running: true } } );
		renderApp( { connector, path: '/sites/site-1/new' } );
		const frame = () => screen.getByRole( 'combobox', COMPOSER ).closest( '[data-chat-frame]' );
		await composer();
		const hide = await screen.findByRole( 'button', { name: 'Hide panel' } );
		expect( frame() ).not.toHaveAttribute( 'data-centered' );
		fireEvent.click( hide );
		await screen.findByRole( 'button', { name: 'Show panel' } );
		expect( frame() ).not.toHaveAttribute( 'data-centered' );
	} );

	it( 'shows the prompt before the new chat has a session', async () => {
		const connector = chatConnector();
		const pending = deferred< ReturnType< typeof makeSession > >();
		connector.createSession.mockReturnValueOnce( pending.promise );
		renderApp( { connector, path: '/sites/site-1/new' } );
		const input = await screen.findByRole( 'combobox', COMPOSER );
		const frame = input.closest( '[data-chat-frame]' );
		expect( frame ).not.toHaveAttribute( 'data-centered' );
		setComposerText( input, 'Build my homepage' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( connector.createSession ).toHaveBeenCalledOnce() );
		expect( frame ).not.toHaveAttribute( 'data-centered' );
		expect( within( scroller() ).getByText( 'Build my homepage' ) ).toBeVisible();
		expect( within( scroller() ).queryByRole( 'time' ) ).not.toBeInTheDocument();
		expect( within( scroller() ).getByText( 'Working' ) ).toBeVisible();
		await act( async () => pending.reject( new Error( 'Unavailable' ) ) );
		const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
		expect( within( queue ).getByText( 'Build my homepage' ) ).toBeVisible();
		expect( within( scroller() ).queryByText( 'Working' ) ).not.toBeInTheDocument();
		expect( frame ).not.toHaveAttribute( 'data-centered' );
	} );
} );

describe( 'SessionView stopped site', () => {
	it( 'offers a stopped site its saved preview until the first prompt is in', async () => {
		const connector = chatConnector();
		connector.getSiteThumbnail.mockResolvedValue( 'data:image/png;base64,preview' );
		const { queryClient } = renderApp( { connector, path: PATH } );
		await composer();

		expect( await screen.findByRole( 'img', { name: 'Saved site preview' } ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'heading', { name: 'What will you make?' } )
		).not.toBeInTheDocument();

		connector.state.sessions = [
			{ ...connector.state.sessions[ 0 ], entries: [ prompt( 'Hello' ) ] },
		];
		await act( () => queryClient.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY } ) );

		await waitFor( () =>
			expect( screen.queryByRole( 'img', { name: 'Saved site preview' } ) ).not.toBeInTheDocument()
		);
	} );
} );

describe( 'SessionView questions', () => {
	it( 'sends a live multi-select inline and leaves the chat draft in place', async () => {
		const connector = chatConnector();
		renderApp( { connector, path: PATH } );
		const input = await screen.findByRole( 'combobox', COMPOSER );
		setComposerText( input, 'Keep this draft' );
		const timestamp = new Date().toISOString();
		const emit = ( event: AgentRunEvent[ 'event' ] ) =>
			connector.emit( 'onAgentEvent', { sessionId: 'chat', runId: 'test-run', event } );
		act( () => {
			emit( { type: 'run.started', timestamp } );
			emit( {
				type: 'question.asked',
				timestamp,
				questions: [
					{
						question: 'Which pages?',
						options: [ 'Blog', 'Contact' ].map( ( label ) => ( { label, description: '' } ) ),
						multiSelect: true,
					},
				],
			} );
		} );
		const card = within( await screen.findByRole( 'group', { name: 'Which pages?' } ) );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
		expect( card.queryByRole( 'button', { name: 'Continue' } ) ).not.toBeInTheDocument();
		fireEvent.click( card.getByRole( 'checkbox', { name: 'Blog' } ) );
		fireEvent.click( card.getByRole( 'checkbox', { name: 'Contact' } ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Send answer' } ) );
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'test-run', {
			'Which pages?': 'Blog, Contact',
		} );
		await waitFor( () => expect( composerText( input ) ).toBe( 'Keep this draft' ) );
	} );

	it( 'keeps checkbox choices while paging and sends all answers once', async () => {
		const connector = chatConnector();
		renderApp( { connector, path: PATH } );
		await composer();
		const timestamp = new Date().toISOString();
		const emit = ( event: AgentRunEvent[ 'event' ] ) =>
			connector.emit( 'onAgentEvent', { sessionId: 'chat', runId: 'test-run', event } );
		const options = ( ...labels: string[] ) =>
			labels.map( ( label ) => ( { label, description: '' } ) );
		act( () => {
			emit( { type: 'run.started', timestamp } );
			emit( {
				type: 'question.asked',
				timestamp,
				questions: [
					{ question: 'Which pages?', options: options( 'Blog', 'Contact' ), multiSelect: true },
					{ question: 'Which layout?', options: options( 'Grid', 'List' ) },
				],
			} );
		} );

		fireEvent.click( await screen.findByRole( 'checkbox', { name: 'Blog' } ) );
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Contact' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		const layout = screen.getByRole( 'group', { name: 'Which layout?' } );
		expect( within( layout ).getByRole( 'button', { name: 'Next' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		fireEvent.click( within( layout ).getByRole( 'button', { name: 'Back' } ) );
		expect( screen.getByRole( 'checkbox', { name: 'Blog' } ) ).toBeChecked();
		expect( screen.getByRole( 'checkbox', { name: 'Contact' } ) ).toBeChecked();
		fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
		fireEvent.click( await screen.findByRole( 'radio', { name: 'Grid' } ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Send' } ) );
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'test-run', {
			'Which pages?': 'Blog, Contact',
			'Which layout?': 'Grid',
		} );
	} );

	it( 'sends each skip and answer once', async () => {
		const connector = chatConnector();
		renderApp( { connector, path: PATH } );
		await composer();
		const timestamp = new Date().toISOString();
		const emit = ( event: AgentRunEvent[ 'event' ] ) =>
			connector.emit( 'onAgentEvent', { sessionId: 'chat', runId: 'test-run', event } );
		act( () => {
			emit( { type: 'run.started', timestamp } );
			emit( {
				type: 'question.asked',
				timestamp,
				questions: [
					{ question: 'Install Jetpack?', options: [ { label: 'Yes', description: '' } ] },
					{ question: 'Pick a layout?', options: [ { label: 'Grid', description: '' } ] },
					{ question: 'Enable comments?', options: [ { label: 'Yes', description: '' } ] },
				],
			} );
		} );

		fireEvent.click( await screen.findByRole( 'button', { name: 'Skip' } ) );
		fireEvent.click( await screen.findByRole( 'radio', { name: 'Grid' } ) );
		await screen.findByText( '3 of 3' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Skip' } ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Send' } ) );
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'test-run', {
			'Install Jetpack?': SKIPPED_QUESTION,
			'Pick a layout?': 'Grid',
			'Enable comments?': SKIPPED_QUESTION,
		} );
	} );

	it( 'accepts typed answers directly on the current question', async () => {
		const connector = chatConnector();
		renderApp( { connector, path: PATH } );
		await composer();
		const options = ( ...labels: string[] ) =>
			labels.map( ( label ) => ( { label, description: '' } ) );
		act( () => {
			for ( const event of [
				{ type: 'run.started', timestamp: new Date().toISOString() },
				{
					type: 'question.asked',
					timestamp: new Date().toISOString(),
					questions: [
						{ question: 'Install Jetpack?', options: options( 'Yes', 'No', 'Something else' ) },
						{ question: 'Activate dark mode?', options: options( 'Yes', 'No', 'Something else' ) },
						{ question: 'Pick a layout?', options: options( 'Grid', 'List' ) },
					],
				},
			] as AgentRunEvent[ 'event' ][] ) {
				connector.emit( 'onAgentEvent', {
					sessionId: 'chat',
					runId: 'test-run',
					event,
				} );
			}
		} );
		const typeAnswer = ( text: string ) => {
			const input = screen.getByRole( 'textbox', { name: 'Something else' } );
			expect( input ).toBeVisible();
			fireEvent.change( input, { target: { value: text } } );
			fireEvent.keyDown( input, { key: 'Enter' } );
		};

		fireEvent.click( await screen.findByRole( 'radio', { name: 'Yes' } ) );
		await screen.findByText( '2 of 3' );
		typeAnswer( 'Only at night' );
		expect( await screen.findByRole( 'group', { name: 'Pick a layout?' } ) ).toBeVisible();
		fireEvent.click(
			within( screen.getByRole( 'group', { name: 'Pick a layout?' } ) ).getByRole( 'button', {
				name: 'Back',
			} )
		);
		fireEvent.click(
			within( screen.getByRole( 'group', { name: 'Activate dark mode?' } ) ).getByRole( 'button', {
				name: 'Back',
			} )
		);
		typeAnswer( 'Later' );
		expect( await screen.findByRole( 'group', { name: 'Activate dark mode?' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
		fireEvent.click( screen.getByRole( 'radio', { name: 'Grid' } ) );

		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Send' } ) );
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'test-run', {
			'Install Jetpack?': 'Later',
			'Activate dark mode?': 'Only at night',
			'Pick a layout?': 'Grid',
		} );
	} );

	it( 'accepts a custom last answer inline without disturbing the regular composer', async () => {
		const connector = chatConnector( { entries: [ prompt( 'Ask me two questions' ) ] } );
		renderApp( { connector, path: PATH } );
		await composer();
		const timestamp = new Date().toISOString();
		const emit = ( event: AgentRunEvent[ 'event' ] ) =>
			connector.emit( 'onAgentEvent', { sessionId: 'chat', runId: 'waiting-run', event } );
		act( () => {
			emit( { type: 'run.started', timestamp } );
			emit( {
				type: 'question.asked',
				timestamp,
				questions: [
					{ question: 'Install Jetpack?', options: [ { label: 'Yes', description: '' } ] },
					{ question: 'Pick a layout?', options: [ { label: 'Grid', description: '' } ] },
				],
			} );
		} );
		fireEvent.click( await screen.findByRole( 'radio', { name: 'Yes' } ) );
		expect( await screen.findByRole( 'radio', { name: 'Grid' } ) ).not.toBeChecked();
		const input = screen.getByRole( 'combobox', COMPOSER );
		setComposerText( input, 'Keep the original draft' );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Something else' } ), {
			target: { value: 'Masonry' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send' } ) );
		expect( composerText( input ) ).toBe( 'Keep the original draft' );
		expect( screen.queryByRole( 'region', { name: 'Queued messages' } ) ).not.toBeInTheDocument();
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith( 'waiting-run', {
			'Install Jetpack?': 'Yes',
			'Pick a layout?': 'Masonry',
		} );
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );
} );

// The transcript scrolls like a log anchored on the user's prompts, laid out
// here at the `top` each one reports.
describe( 'useAnchoredScroll', () => {
	function AnchoredLog( { tops }: { tops: number[] } ) {
		const [ node, setNode ] = useState< HTMLDivElement | null >( null );
		const { isScrolledAway, scrollToLatest } = useAnchoredScroll( {
			scrollNode: node,
			sessionId: 'chat',
			content: tops,
			paused: false,
		} );
		return (
			<>
				<div ref={ setNode } data-testid="scroller">
					{ tops.map( ( top, index ) => (
						<div key={ index } data-scroll-anchor="" data-top={ top } />
					) ) }
				</div>
				<button
					type="button"
					data-visible={ isScrolledAway || undefined }
					onClick={ scrollToLatest }
				>
					Jump to latest
				</button>
			</>
		);
	}

	function renderLog( tops: number[] ) {
		const view = render( <AnchoredLog tops={ tops } /> );
		return {
			scroller: screen.getByTestId( 'scroller' ),
			layOut: ( next: number[] ) => view.rerender( <AnchoredLog tops={ next } /> ),
		};
	}

	function layOutTall() {
		vi.spyOn( HTMLElement.prototype, 'scrollHeight', 'get' ).mockReturnValue( 3000 );
		vi.spyOn( HTMLElement.prototype, 'clientHeight', 'get' ).mockReturnValue( 600 );
	}

	beforeEach( () => {
		vi.spyOn( Element.prototype, 'getBoundingClientRect' ).mockImplementation( function (
			this: Element
		) {
			return { top: Number( ( this as HTMLElement ).dataset.top ?? 0 ) } as DOMRect;
		} );
	} );

	it( 'opens a long chat at its last prompt, with a way back to the latest', async () => {
		layOutTall();
		const { scroller: node } = renderLog( [ 100, 900, 1500 ] );

		expect( node.scrollTop ).toBe( 1436 );
		await waitFor( () => expect( jumpButton() ).toHaveAttribute( 'data-visible' ) );
	} );

	it( 'holds the last prompt in place while images above it load, until the user scrolls', () => {
		layOutTall();
		const { scroller: node, layOut } = renderLog( [ 100, 900, 1500 ] );

		layOut( [ 100, 900, 964 ] );
		expect( node.scrollTop ).toBe( 2336 );

		fireEvent.wheel( node );
		layOut( [ 100, 900, 1200 ] );
		expect( node.scrollTop ).toBe( 2336 );
	} );

	it( 'stops holding once find in page scrolls the view', () => {
		layOutTall();
		const { scroller: node, layOut } = renderLog( [ 100, 900, 1500 ] );

		const lastPrompt = [ ...node.querySelectorAll< HTMLElement >( '[data-scroll-anchor]' ) ].at(
			-1
		)!;
		node.scrollTop = 400;
		lastPrompt.dataset.top = '2536';
		fireEvent.scroll( node );
		layOut( [ 100, 900, 964 ] );
		expect( node.scrollTop ).toBe( 400 );
	} );

	it( 'shows the beginning of a tall first prompt when sending into an empty chat', () => {
		const { scroller: node, layOut } = renderLog( [] );
		setScrollMetrics( node, { scrollTop: 0, clientHeight: 600, scrollHeight: 1800 } );
		layOut( [ 64 ] );
		expect( node.scrollTop ).toBe( 0 );
		expect( jumpButton() ).toHaveAttribute( 'data-visible' );
	} );

	it( 'stops following the moment the user scrolls up while a reply streams', async () => {
		const { scroller: node, layOut } = renderLog( [ 0 ] );
		setScrollMetrics( node, { scrollTop: 1200, clientHeight: 600, scrollHeight: 1800 } );
		fireEvent.scroll( node );
		layOut( [ 0, 700 ] );
		expect( node.scrollTop ).toBe( 1800 );

		fireEvent.wheel( node, { deltaY: -40 } );
		setScrollMetrics( node, { scrollTop: 1800, scrollHeight: 3000 } );
		layOut( [ 0, 700 ] );

		expect( node.scrollTop ).toBe( 1800 );
		await waitFor( () => expect( jumpButton() ).toHaveAttribute( 'data-visible' ) );
	} );
} );

describe( 'isScrolledAwayFromLatest', () => {
	it.each( [
		{ case: 'at the very bottom', scrollTop: 600, scrollHeight: 1000, away: false },
		{ case: 'within the near-bottom threshold', scrollTop: 595, scrollHeight: 1000, away: false },
		{ case: 'scrolled beyond the threshold', scrollTop: 500, scrollHeight: 1000, away: true },
		{ case: 'when the content fits', scrollTop: 0, scrollHeight: 400, away: false },
	] )( 'is $away $case', ( { scrollTop, scrollHeight, away } ) => {
		expect( isScrolledAwayFromLatest( { scrollTop, scrollHeight, clientHeight: 400 } ) ).toBe(
			away
		);
	} );
} );
