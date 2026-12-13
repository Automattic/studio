import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { rememberAccountJourney } from '@/data/account-analytics';
import { getVisibleToasts } from '@/data/app-messages';
import { createLocalConnector } from '@/data/core/connectors/local';
import { ASSISTANT_QUOTA_QUERY_KEY } from '@/data/queries/use-assistant-quota';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import {
	GLOBAL_SKILLS_QUERY_KEY,
	SITE_AGENT_FILES_QUERY_KEY,
} from '@/data/queries/use-site-agent-files';
import {
	aiSettings,
	createFakeConnector,
	makeSession,
	type FakeConnector,
} from '@/test/fake-connector';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import {
	assistantTextEntry,
	turnClosedEntry,
	visualAnnotationsEntry,
} from '@/test/session-entries';
import { useAgentRun, useSiteAgentActivity } from './use-agent-run';
import type { AgentRunEvent, Connector, LoadedAiSession, SessionEntry } from '@/data/core';
import type { QueryClient } from '@tanstack/react-query';

type Runs = Awaited< ReturnType< Connector[ 'getActiveAgentRuns' ] > >;

function Harness() {
	const run = useAgentRun( 'session-1' );
	const activity = useSiteAgentActivity( [ 'session-1' ] );
	return (
		<>
			<span data-testid="activity">{ activity }</span>
			<span data-testid="phase">{ run.hasActiveRun ? 'active' : 'idle' }</span>
			<span data-testid="queue-count">{ run.queuedPrompts.length }</span>
			<span data-testid="queue-paused">{ String( run.queuePauseReason !== null ) }</span>
			<span data-testid="started-at">{ run.startedAt ?? 'none' }</span>
			<button onClick={ () => void run.sendMessage( 'Queued follow-up' ).catch( () => {} ) }>
				Queue
			</button>
			<button onClick={ () => void run.sendMessage( 'Queued follow-up', { delivery: 'steer' } ) }>
				Steer
			</button>
			<button onClick={ () => run.answerQuestion( 'Q1', 'A1' ) }>Answer Q1</button>
			<button onClick={ () => run.answerQuestion( 'Q2', SKIPPED_QUESTION ) }>Skip Q2</button>
			<button onClick={ () => void run.interrupt() }>Stop</button>
			<button onClick={ run.resumeQueue }>Resume</button>
			<button onClick={ () => void run.sendQueuedPrompt( run.queuedPrompts[ 0 ] ) }>
				Send queued
			</button>
		</>
	);
}

function session(): LoadedAiSession {
	return { summary: makeSession( { id: 'session-1' } ), entries: [] };
}

async function setup(
	{
		connector = createFakeConnector( { sessions: [ session() ] } ),
		queryClient = createTestQueryClient(),
	}: { connector?: FakeConnector; queryClient?: QueryClient } = {},
	ui = <Harness />
) {
	const view = renderWithProviders( ui, { connector, queryClient } );
	await waitFor( () => expect( connector.listenerCount( 'onAgentEvent' ) ).toBeGreaterThan( 0 ) );
	return { ...view, connector, queryClient };
}

function deferred< T >() {
	let resolve!: ( value: T ) => void;
	const promise = new Promise< T >( ( accept ) => {
		resolve = accept;
	} );
	return { promise, resolve };
}

const event = ( runId: string, payload: AgentRunEvent[ 'event' ] ): AgentRunEvent => ( {
	sessionId: 'session-1',
	runId,
	event: payload,
} );
const started = ( runId: string, timestamp = new Date().toISOString() ) =>
	event( runId, { type: 'run.started', timestamp } );
const exited = ( runId: string ) =>
	event( runId, {
		type: 'run.exited',
		timestamp: new Date().toISOString(),
		status: 'success',
		code: 0,
	} as AgentRunEvent[ 'event' ] );
const phase = () => screen.getByTestId( 'phase' );

describe( 'useAgentRun queued handoff', () => {
	it( 'hydrates an existing run when streaming starts before the snapshot arrives', async () => {
		const snapshot = deferred< Runs >();
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.getActiveAgentRuns.mockReturnValue( snapshot.promise );
		await setup( { connector } );
		act( () =>
			connector.emit(
				'onAgentEvent',
				event( 'existing-run', {
					type: 'message',
					timestamp: new Date().toISOString(),
					message: {
						type: 'message_update',
						message: { role: 'assistant', content: [ { type: 'text', text: 'Still working' } ] },
					},
				} as AgentRunEvent[ 'event' ] )
			)
		);
		await act( async () =>
			snapshot.resolve( [
				{ sessionId: 'session-1', runId: 'existing-run', startedAt: 1, phase: 'running' },
			] as Runs )
		);
		expect( phase() ).toHaveTextContent( 'active' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await waitFor( () =>
			expect( connector.interruptAgentRun ).toHaveBeenCalledWith( 'existing-run' )
		);
	} );

	it( 'reconciles a completed run after the browser event stream reconnects', async () => {
		const streams: MockStream[] = [];
		class MockStream extends EventTarget {
			onmessage: ( ( event: MessageEvent ) => void ) | null = null;
			onopen: ( ( event: Event ) => void ) | null = null;
			onerror: ( ( event: Event ) => void ) | null = null;
			close() {}
			constructor() {
				super();
				streams.push( this );
			}
			emit( streamEvent: Event ) {
				this.dispatchEvent( streamEvent );
				if ( streamEvent.type === 'open' ) this.onopen?.( streamEvent );
				if ( streamEvent.type === 'error' ) this.onerror?.( streamEvent );
				if ( streamEvent.type === 'message' ) this.onmessage?.( streamEvent as MessageEvent );
			}
		}
		vi.stubGlobal( 'EventSource', MockStream );
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => new Response( JSON.stringify( [] ) ) )
		);
		const local = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await local.init?.();
		const stream = streams[ 0 ];
		const connector = createFakeConnector(
			{ sessions: [ session() ] },
			{
				getActiveAgentRuns: local.getActiveAgentRuns,
				onAgentEvent: local.onAgentEvent,
				onConnectionRestored: local.onConnectionRestored,
			}
		);
		try {
			renderWithProviders( <Harness />, { connector } );
			await waitFor( () => expect( connector.onAgentEvent ).toHaveBeenCalled() );
			stream.emit( new Event( 'open' ) );
			act( () =>
				stream.emit(
					new MessageEvent( 'message', {
						data: JSON.stringify( { channel: 'agent', payload: started( 'run-old' ) } ),
					} )
				)
			);
			expect( phase() ).toHaveTextContent( 'active' );
			act( () => {
				stream.emit( new Event( 'error' ) );
				stream.emit( new Event( 'open' ) );
			} );
			await waitFor( () => expect( phase() ).toHaveTextContent( 'idle' ) );
		} finally {
			vi.unstubAllGlobals();
		}
	} );

	it( 'does not resurrect an exited run from a delayed initial snapshot', async () => {
		const snapshot = deferred< Runs >();
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.getActiveAgentRuns.mockReturnValue( snapshot.promise );
		await setup( { connector } );
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old' ) );
			connector.emit( 'onAgentEvent', exited( 'run-old' ) );
		} );
		await act( async () =>
			snapshot.resolve( [
				{ sessionId: 'session-1', runId: 'run-old', startedAt: Date.now(), phase: 'running' },
			] as Runs )
		);
		expect( phase() ).toHaveTextContent( 'idle' );
	} );

	it( 'keeps a newer live run when an older snapshot arrives', async () => {
		const snapshot = deferred< Runs >();
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.getActiveAgentRuns.mockReturnValue( snapshot.promise );
		await setup( { connector } );
		act( () => connector.emit( 'onAgentEvent', started( 'new-run' ) ) );
		await act( async () =>
			snapshot.resolve( [
				{
					sessionId: 'session-1',
					runId: 'old-run',
					startedAt: 1,
					phase: 'running',
					pendingQuestions: [],
				},
			] as Runs )
		);
		act( () => connector.emit( 'onAgentEvent', exited( 'new-run' ) ) );
		expect( phase() ).toHaveTextContent( 'idle' );
	} );

	it( 'dispatches queued follow-ups after reconnecting and refreshes the transcript', async () => {
		const { connector, queryClient } = await setup();
		act( () => connector.emit( 'onAgentEvent', started( 'run-old' ) ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		const invalidate = vi.spyOn( queryClient, 'invalidateQueries' );
		connector.getActiveAgentRuns.mockResolvedValue( [] );
		await act( async () => connector.emit( 'onConnectionRestored' ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( invalidate ).toHaveBeenCalledWith(
			{ queryKey: SESSIONS_QUERY_KEY },
			{ cancelRefetch: false }
		);
		expect( invalidate ).toHaveBeenCalledWith( { queryKey: ASSISTANT_QUOTA_QUERY_KEY } );
	} );

	it( 'ignores a snapshot that lands after a newer one', async () => {
		const { connector } = await setup();
		const older = deferred< Runs >();
		const newer = deferred< Runs >();
		connector.getActiveAgentRuns
			.mockReturnValueOnce( older.promise )
			.mockReturnValueOnce( newer.promise );
		act( () => {
			connector.emit( 'onConnectionRestored' );
			connector.emit( 'onConnectionRestored' );
		} );
		await act( async () => newer.resolve( [] ) );
		await act( async () =>
			older.resolve( [
				{ sessionId: 'session-1', runId: 'run-1', startedAt: 1, phase: 'running' },
			] as Runs )
		);
		expect( phase() ).toHaveTextContent( 'idle' );
	} );

	it( 'dispatches skipped questions with the other answers without stopping the run', async () => {
		const { connector } = await setup();
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old' ) );
			connector.emit(
				'onAgentEvent',
				event( 'run-old', {
					type: 'question.asked',
					timestamp: '2026-06-24T12:00:01.000Z',
					questions: [
						{ question: 'Q1', options: [ { label: 'A1', description: '' } ] },
						{ question: 'Q2', options: [ { label: 'A2', description: '' } ] },
					],
				} as AgentRunEvent[ 'event' ] )
			);
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Skip Q2' } ) );
		await waitFor( () =>
			expect( connector.answerAgentQuestion ).toHaveBeenCalledWith( 'run-old', {
				Q1: 'A1',
				Q2: SKIPPED_QUESTION,
			} )
		);
		expect( connector.interruptAgentRun ).not.toHaveBeenCalled();
	} );

	it( 'returns to idle when Stop is followed by a failed start', async () => {
		const { connector, queryClient } = await setup();
		queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, 'session-1' ], session() );
		const start = deferred< void >();
		connector.continueSession.mockImplementationOnce( async () => {
			await start.promise;
			throw new Error( 'Failed to start' );
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await act( async () => start.resolve() );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'idle' ) );
		expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '1' );
		expect( screen.getByTestId( 'queue-paused' ) ).toHaveTextContent( 'true' );
		expect(
			queryClient.getQueryData< LoadedAiSession >( [ ...SESSIONS_QUERY_KEY, 'session-1' ] )?.entries
		).toEqual( [] );
		fireEvent.click( screen.getByRole( 'button', { name: 'Resume' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
		expect( connector.interruptAgentRun ).not.toHaveBeenCalled();
	} );

	it( 'reconciles a lost acknowledgement against the request ID even when the question repeats', async () => {
		const { connector } = await setup();
		const questions = [ { question: 'Q1', options: [ { label: 'A1', description: '' } ] } ];
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old' ) );
			connector.emit(
				'onAgentEvent',
				event( 'run-old', {
					type: 'question.asked',
					timestamp: '',
					questionRequestId: 'first',
					questions,
				} )
			);
		} );
		connector.answerAgentQuestion.mockRejectedValueOnce( new Error( 'Offline' ) );
		connector.getActiveAgentRuns.mockResolvedValue( [
			{
				sessionId: 'session-1',
				runId: 'run-old',
				startedAt: 1,
				phase: 'running',
				pendingQuestions: questions,
				questionRequestId: 'second',
			},
		] );
		await act( async () => fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) ) );
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith(
			'run-old',
			{ Q1: 'A1' },
			'first'
		);
		await act( async () => fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) ) );
		expect( connector.answerAgentQuestion ).toHaveBeenLastCalledWith(
			'run-old',
			{ Q1: 'A1' },
			'second'
		);
	} );

	it( 'keeps the question open when a draft queues', async () => {
		const { connector } = await setup();
		act( () => {
			connector.emit( 'onAgentEvent', started( 'waiting-run' ) );
			connector.emit(
				'onAgentEvent',
				event( 'waiting-run', {
					type: 'question.asked',
					timestamp: new Date().toISOString(),
					questions: [ { question: 'Q1', options: [ { label: 'A1', description: '' } ] } ],
				} )
			);
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
		expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '1' );
		expect( screen.getByTestId( 'activity' ) ).toHaveTextContent( 'pending-question' );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) );
		expect( connector.answerAgentQuestion ).toHaveBeenLastCalledWith( 'waiting-run', { Q1: 'A1' } );
	} );

	it( 'recovers questions asked during a lost connection', async () => {
		const { connector } = await setup();
		connector.getActiveAgentRuns.mockResolvedValue( [
			{
				sessionId: 'session-1',
				runId: 'run-old',
				startedAt: 1,
				phase: 'running',
				pendingQuestions: [ { question: 'Q1', options: [ { label: 'A1', description: '' } ] } ],
			},
		] as Runs );
		await act( async () => connector.emit( 'onConnectionRestored' ) );
		await waitFor( () =>
			expect( screen.getByTestId( 'activity' ) ).toHaveTextContent( 'pending-question' )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) );
		await waitFor( () =>
			expect( connector.answerAgentQuestion ).toHaveBeenCalledWith( 'run-old', { Q1: 'A1' } )
		);
	} );

	it( 'restores a saved annotation reply before sending a queued follow-up', async () => {
		const annotation = visualAnnotationsEntry( [ { comment: 'Reduce the space here' } ] );
		const current = { ...session(), entries: [ annotation ] };
		const savedReply = assistantTextEntry( 'I reduced the space.' );
		const saved = deferred< LoadedAiSession >();
		const queryClient = createTestQueryClient();
		const key = [ ...SESSIONS_QUERY_KEY, 'session-1' ];
		queryClient.setQueryData( key, current );
		const connector = createFakeConnector( { sessions: [ current ] } );
		connector.getSession.mockReturnValue( saved.promise );
		await setup( { connector, queryClient } );
		act( () => connector.emit( 'onAgentEvent', started( 'run-old', '2026-06-24T12:00:00.000Z' ) ) );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'active' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		act( () => connector.emit( 'onAgentEvent', exited( 'run-old' ) ) );
		await waitFor( () => expect( connector.getSession ).toHaveBeenCalledWith( 'session-1' ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		await act( async () =>
			saved.resolve( {
				...current,
				entries: [ annotation, savedReply, turnClosedEntry( 'success' ) ],
			} )
		);
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledWith(
				'session-1',
				'Queued follow-up',
				expect.objectContaining( { displayMessage: 'Queued follow-up' } )
			)
		);
		const entries = queryClient.getQueryData< LoadedAiSession >( key )!.entries;
		expect( entries[ 1 ] ).toEqual( savedReply );
		expect( entries.at( -1 ) ).toMatchObject( {
			customType: 'studio.user_prompt',
			data: { text: 'Queued follow-up' },
		} );
	} );

	it.each( [ 'wpcom', 'anthropic' ] as const )(
		'only holds WordPress.com queues when credits run out: %s',
		async ( provider ) => {
			const connector = createFakeConnector(
				{ sessions: [ session() ] },
				{
					getAiSettings: async () => aiSettings( provider, [ 'wpcom', 'anthropic' ] ),
				}
			);
			const queryClient = createTestQueryClient();
			await setup( { connector, queryClient } );
			act( () => connector.emit( 'onAgentEvent', started( 'run-old' ) ) );
			await waitFor( () => expect( phase() ).toHaveTextContent( 'active' ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
			act( () => {
				queryClient.setQueryData( ASSISTANT_QUOTA_QUERY_KEY, {
					costCap: 100,
					costUsage: 100,
					allowanceRemaining: 0,
					purchasedRemaining: 0,
					hasPaymentMethod: true,
				} );
			} );
			connector.getStudioAssistantQuota.mockResolvedValue( {
				costCap: 100,
				costUsage: 100,
				allowanceRemaining: 0,
				purchasedRemaining: 0,
				hasPaymentMethod: true,
			} as never );
			act( () => connector.emit( 'onAgentEvent', exited( 'run-old' ) ) );
			if ( provider === 'wpcom' ) {
				await waitFor( () => expect( phase() ).toHaveTextContent( 'idle' ) );
				expect( connector.continueSession ).not.toHaveBeenCalled();
			} else {
				await waitFor( () =>
					expect( connector.continueSession ).toHaveBeenCalledWith(
						'session-1',
						'Queued follow-up',
						expect.anything()
					)
				);
			}
		}
	);

	it( 'restores unanswered questions when attaching to an already waiting run', async () => {
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.getActiveAgentRuns.mockResolvedValueOnce( [
			{
				sessionId: 'session-1',
				runId: 'waiting-run',
				startedAt: Date.now(),
				phase: 'running',
				pendingQuestions: [ { question: 'Q1', options: [ { label: 'A1', description: '' } ] } ],
			},
		] as Runs );
		await setup( { connector } );
		await waitFor( () =>
			expect( screen.getByTestId( 'activity' ) ).toHaveTextContent( 'pending-question' )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) );
		await waitFor( () =>
			expect( connector.answerAgentQuestion ).toHaveBeenCalledWith( 'waiting-run', { Q1: 'A1' } )
		);
		await waitFor( () =>
			expect( screen.getByTestId( 'activity' ) ).toHaveTextContent( 'working' )
		);
	} );

	it( 'closes a blocked question batch before it interrupts', async () => {
		const { connector } = await setup();
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old', '2026-06-24T12:00:00.000Z' ) );
			connector.emit(
				'onAgentEvent',
				event( 'run-old', {
					type: 'question.asked',
					timestamp: '2026-06-24T12:00:01.000Z',
					questions: [
						{ question: 'Q1', options: [ { label: 'A1', description: '' } ] },
						{ question: 'Q2', options: [ { label: 'A2', description: '' } ] },
					],
				} as AgentRunEvent[ 'event' ] )
			);
		} );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'active' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await waitFor( () =>
			expect( connector.answerAgentQuestion ).toHaveBeenCalledWith( 'run-old', {
				Q1: 'A1',
				Q2: STOPPED_WITHOUT_ANSWER,
			} )
		);
		await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalled() );
		expect( connector.answerAgentQuestion.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			connector.interruptAgentRun.mock.invocationCallOrder[ 0 ]
		);
	} );

	it( 'still stops a run when the question has already closed', async () => {
		const { connector } = await setup();
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old' ) );
			connector.emit(
				'onAgentEvent',
				event( 'run-old', {
					type: 'question.asked',
					timestamp: '',
					questionRequestId: 'stale',
					questions: [ { question: 'Q1', options: [] } ],
				} )
			);
		} );
		connector.answerAgentQuestion.mockRejectedValueOnce( new Error( 'Already answered' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalledWith( 'run-old' ) );
		expect( connector.answerAgentQuestion ).toHaveBeenCalledExactlyOnceWith(
			'run-old',
			{ Q1: STOPPED_WITHOUT_ANSWER },
			'stale'
		);
	} );

	it( 'keeps force stop available and holds queued messages until the interrupted process exits', async () => {
		const { connector } = await setup();
		act( () => connector.emit( 'onAgentEvent', started( 'run-old' ) ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalledTimes( 1 ) );
		expect( phase() ).toHaveTextContent( 'active' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalledTimes( 2 ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		act( () =>
			connector.emit(
				'onAgentEvent',
				event( 'run-old', { type: 'run.interrupted', timestamp: new Date().toISOString() } )
			)
		);
		expect( screen.getByTestId( 'queue-paused' ) ).toHaveTextContent( 'true' );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Resume' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
	} );

	it( 'interrupts without answering anything when no questions are open', async () => {
		const { connector } = await setup();
		act( () => connector.emit( 'onAgentEvent', started( 'run-old' ) ) );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'active' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stop' } ) );
		await waitFor( () => expect( connector.interruptAgentRun ).toHaveBeenCalledWith( 'run-old' ) );
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
	} );

	it( 'leaves a running turn alone when no questions are pending', async () => {
		const { connector } = await setup();
		act( () => connector.emit( 'onAgentEvent', started( 'run-old' ) ) );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'active' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'active' ) );
		expect( connector.interruptAgentRun ).not.toHaveBeenCalled();
		expect( connector.answerAgentQuestion ).not.toHaveBeenCalled();
	} );

	it( 'still invalidates when a run ends without a queued follow-up', async () => {
		const queryClient = createTestQueryClient();
		const invalidateSpy = vi.spyOn( queryClient, 'invalidateQueries' );
		const { connector } = await setup( { queryClient } );
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old' ) );
			connector.emit( 'onAgentEvent', exited( 'run-old' ) );
		} );
		expect( invalidateSpy ).toHaveBeenCalledWith(
			{ queryKey: SESSIONS_QUERY_KEY, exact: true },
			{ cancelRefetch: false }
		);
		expect( invalidateSpy ).toHaveBeenCalledWith( {
			queryKey: [ ...SESSIONS_QUERY_KEY, 'session-1' ],
			exact: true,
		} );
		expect( invalidateSpy ).toHaveBeenCalledWith( { queryKey: ASSISTANT_QUOTA_QUERY_KEY } );
		// The run may have saved a skill: the `/` menu and Settings read them again.
		expect( invalidateSpy ).toHaveBeenCalledWith( { queryKey: GLOBAL_SKILLS_QUERY_KEY } );
		expect( invalidateSpy ).toHaveBeenCalledWith( { queryKey: SITE_AGENT_FILES_QUERY_KEY } );
	} );

	it( 'preserves the optimistic start time when the backend acknowledges the run', async () => {
		const start = deferred< { runId: string } >();
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.continueSession.mockReturnValue( start.promise );
		await setup( { connector } );
		const nowSpy = vi.spyOn( Date, 'now' ).mockReturnValue( 1_000 );
		try {
			fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
			await waitFor( () =>
				expect( screen.getByTestId( 'started-at' ) ).toHaveTextContent( '1000' )
			);
			nowSpy.mockReturnValue( 2_000 );
			await act( async () => start.resolve( { runId: 'run-next' } ) );
			expect( screen.getByTestId( 'started-at' ) ).toHaveTextContent( '1000' );
			act( () =>
				connector.emit( 'onAgentEvent', started( 'run-next', '1970-01-01T00:00:03.000Z' ) )
			);
			expect( screen.getByTestId( 'started-at' ) ).toHaveTextContent( '1000' );
		} finally {
			nowSpy.mockRestore();
		}
	} );

	it( 'preserves assistant steps across streamed messages in a tool loop', async () => {
		const queryClient = createTestQueryClient();
		queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, 'session-1' ], session() );
		const { connector } = await setup( { queryClient } );
		const emit = ( type: 'message_update' | 'message_end', text: string ) =>
			connector.emit(
				'onAgentEvent',
				event( 'stream-run', {
					type: 'message',
					timestamp: new Date().toISOString(),
					message: { type, message: { role: 'assistant', content: [ { type: 'text', text } ] } },
				} as AgentRunEvent[ 'event' ] )
			);
		act( () => {
			emit( 'message_update', 'Inspecting' );
			emit( 'message_end', 'Inspecting your theme' );
			emit( 'message_update', 'Updating' );
			emit( 'message_update', 'Updating the header' );
			emit( 'message_end', 'Updated the header' );
		} );
		const entries = queryClient.getQueryData< LoadedAiSession >( [
			...SESSIONS_QUERY_KEY,
			'session-1',
		] )!.entries;
		expect( entries ).toHaveLength( 2 );
		expect( new Set( entries.map( ( entry ) => entry.id ) ).size ).toBe( 2 );
		expect( JSON.stringify( entries ) ).toContain( 'Inspecting your theme' );
		expect( JSON.stringify( entries ) ).toContain( 'Updated the header' );
	} );

	it( 'keeps only the latest progress of a running tool in the transcript', async () => {
		const queryClient = createTestQueryClient();
		queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, 'session-1' ], session() );
		const { connector } = await setup( { queryClient } );
		const progress = ( message: string ) =>
			connector.emit(
				'onAgentEvent',
				event( 'push-run', {
					type: 'message',
					timestamp: new Date().toISOString(),
					message: {
						type: 'tool_execution_update',
						toolCallId: 'push-1',
						partialResult: { content: [], details: { studioProgress: { message } } },
					},
				} as AgentRunEvent[ 'event' ] )
			);
		act( () => {
			for ( let i = 0; i < 50; i++ ) {
				progress( 'Uploading archive… (21%)' );
			}
			progress( 'Uploading archive… (22%)' );
		} );
		const entries = queryClient.getQueryData< LoadedAiSession >( [
			...SESSIONS_QUERY_KEY,
			'session-1',
		] )!.entries;
		expect( entries ).toHaveLength( 1 );
		expect( JSON.stringify( entries ) ).toContain( 'Uploading archive… (22%)' );
	} );

	it( 'dispatches queued prompts after the chat panel unmounts', async () => {
		function Toggle() {
			const [ shown, setShown ] = useState( true );
			return (
				<>
					<button onClick={ () => setShown( false ) }>Hide chat</button>
					{ shown ? <Harness /> : <div>Preview only</div> }
				</>
			);
		}
		const { connector } = await setup( undefined, <Toggle /> );
		act( () => connector.emit( 'onAgentEvent', started( 'hidden-run' ) ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Hide chat' } ) );
		act( () => connector.emit( 'onAgentEvent', exited( 'hidden-run' ) ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
	} );
	it( 'returns to idle when a run fails to start', async () => {
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.continueSession.mockRejectedValue( new Error( 'offline' ) );
		await setup( { connector } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalled() );
		await waitFor( () => expect( phase() ).toHaveTextContent( 'idle' ) );
	} );

	it( 'stays idle when a run exits before its start is acknowledged', async () => {
		const start = deferred< { runId: string } >();
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.continueSession.mockReturnValue( start.promise );
		await setup( { connector } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalled() );
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-next' ) );
			connector.emit( 'onAgentEvent', exited( 'run-next' ) );
		} );
		await act( async () => start.resolve( { runId: 'run-next' } ) );
		expect( phase() ).toHaveTextContent( 'idle' );
	} );

	it( 'puts the questions back when an answer fails to send', async () => {
		const connector = createFakeConnector( { sessions: [ session() ] } );
		connector.answerAgentQuestion.mockRejectedValue( new Error( 'lost' ) );
		await setup( { connector } );
		act( () => {
			connector.emit( 'onAgentEvent', started( 'run-old' ) );
			connector.emit(
				'onAgentEvent',
				event( 'run-old', {
					type: 'question.asked',
					timestamp: new Date().toISOString(),
					questions: [ { question: 'Q1', options: [ { label: 'A1', description: '' } ] } ],
				} as AgentRunEvent[ 'event' ] )
			);
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Answer Q1' } ) );
		await waitFor( () => expect( connector.answerAgentQuestion ).toHaveBeenCalled() );
		await waitFor( () =>
			expect( screen.getByTestId( 'activity' ) ).toHaveTextContent( 'pending-question' )
		);
		expect( getVisibleToasts().at( -1 ) ).toMatchObject( {
			title: 'Couldn’t send the answers',
			description: 'lost',
		} );
	} );

	it( 'streams a reply into one entry, holding back tool calls until it ends', async () => {
		const queryClient = createTestQueryClient();
		const key = [ ...SESSIONS_QUERY_KEY, 'session-1' ];
		queryClient.setQueryData( key, session() );
		const { connector } = await setup( { queryClient } );
		const text = ( value: string ) => ( { type: 'text', text: value } );
		const toolCall = { type: 'toolCall', id: 'call-1', name: 'Edit', arguments: {} };
		const emit = ( type: 'message_update' | 'message_end', content: unknown[] ) =>
			act( () =>
				connector.emit(
					'onAgentEvent',
					event( 'run-1', {
						type: 'message',
						timestamp: new Date().toISOString(),
						message: { type, message: { role: 'assistant', content } },
					} as AgentRunEvent[ 'event' ] )
				)
			);
		const contents = () =>
			queryClient
				.getQueryData< LoadedAiSession >( key )!
				.entries.map( ( entry ) => ( entry as { message: { content: unknown } } ).message.content );

		emit( 'message_update', [ text( 'Upd' ) ] );
		emit( 'message_update', [ text( 'Updating' ) ] );
		emit( 'message_update', [ text( 'Updating the header' ), toolCall ] );
		expect( contents() ).toEqual( [ [ text( 'Upd' ) ] ] );
		await waitFor( () => expect( contents() ).toEqual( [ [ text( 'Updating the header' ) ] ] ) );

		emit( 'message_end', [ text( 'Updating the header.' ), toolCall ] );
		expect( contents() ).toEqual( [ [ text( 'Updating the header.' ), toolCall ] ] );
	} );
} );

describe( 'account journeys follow the dispatched turn', () => {
	const journey = () =>
		( {
			placement: 'settings_ai',
			intent: 'build',
			journey_id: crypto.randomUUID(),
		} ) as const;
	const completed = (
		runId: string,
		turnId?: string,
		edits?: number,
		status: 'success' | 'error' = 'success'
	) =>
		event( runId, {
			type: 'turn.completed',
			timestamp: new Date().toISOString(),
			sessionId: 'session-1',
			status,
			turnId,
			edits,
		} );

	it.each( [
		[ undefined, 'ai_response' ],
		[ 0, 'ai_response' ],
		[ 2, 'ai_edit' ],
	] as const )( 'keeps edit evidence honest (edits=%s)', async ( edits, kind ) => {
		const { connector } = await setup();
		const context = journey();
		rememberAccountJourney( connector, context );
		connector.continueSession.mockResolvedValue( { runId: 'run-a' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		const turnId = connector.continueSession.mock.calls[ 0 ][ 2 ]!.turnId!;
		await act( async () =>
			connector.emit( 'onAgentEvent', completed( 'run-a', crypto.randomUUID(), 3 ) )
		);
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
			expect.anything()
		);
		await act( async () => connector.emit( 'onAgentEvent', completed( 'run-a', turnId, edits ) ) );
		expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED, {
			...context,
			completion_kind: kind,
			turn_id: turnId,
		} );
		await act( async () => connector.emit( 'onAgentEvent', completed( 'run-a', turnId, edits ) ) );
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED
			)
		).toHaveLength( 1 );
	} );

	it( 'does not complete a queued journey from the previous turn', async () => {
		const { connector } = await setup();
		act( () => connector.emit( 'onAgentEvent', started( 'run-old' ) ) );
		rememberAccountJourney( connector, journey() );
		connector.continueSession.mockResolvedValue( { runId: 'run-new' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		await act( async () =>
			connector.emit( 'onAgentEvent', completed( 'run-old', crypto.randomUUID(), 1 ) )
		);
		await act( async () => connector.emit( 'onAgentEvent', exited( 'run-old' ) ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		const turnId = connector.continueSession.mock.calls[ 0 ][ 2 ]!.turnId!;
		await act( async () => connector.emit( 'onAgentEvent', completed( 'run-old', turnId, 1 ) ) );
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
			expect.anything()
		);
		await act( async () => connector.emit( 'onAgentEvent', completed( 'run-new', turnId, 1 ) ) );
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
			expect.objectContaining( { turn_id: turnId, completion_kind: 'ai_edit' } )
		);
	} );

	it( 'does not convert failed turns or reconstruct attribution after reload', async () => {
		const view = await setup();
		const { connector } = view;
		rememberAccountJourney( connector, journey() );
		connector.continueSession.mockResolvedValue( { runId: 'run-a' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		const turnId = connector.continueSession.mock.calls[ 0 ][ 2 ]!.turnId!;
		await act( async () =>
			connector.emit( 'onAgentEvent', completed( 'run-a', turnId, 1, 'error' ) )
		);
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
			expect.anything()
		);
		view.unmount();
		await setup( { connector } );
		await act( async () => connector.emit( 'onAgentEvent', completed( 'run-a', turnId, 1 ) ) );
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
			expect.anything()
		);
	} );
} );

it( 'does not cross attribution between overlapping sessions', async () => {
	function Parallel() {
		const a = useAgentRun( 'session-1' );
		const b = useAgentRun( 'session-2' );
		return (
			<>
				<button onClick={ () => void a.sendMessage( 'a' ) }>Send A</button>
				<button onClick={ () => void b.sendMessage( 'b' ) }>Send B</button>
			</>
		);
	}
	const first = session();
	const second = {
		summary: makeSession( { id: 'session-2', ownerSiteId: 'site-b' } ),
		entries: [],
	};
	first.summary.ownerSiteId = 'site-a';
	const connector = createFakeConnector( { sessions: [ first, second ] } );
	const queryClient = createTestQueryClient();
	queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, 'session-1' ], first );
	queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, 'session-2' ], second );
	await setup( { connector, queryClient }, <Parallel /> );
	const a = { placement: 'settings_ai', intent: 'build', journey_id: crypto.randomUUID() } as const;
	const b = { ...a, journey_id: crypto.randomUUID() };
	rememberAccountJourney( connector, a, 'site-a' );
	rememberAccountJourney( connector, b, 'site-b' );
	connector.continueSession.mockImplementation( async ( id ) => ( { runId: `run-${ id }` } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send A' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send B' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
	const idA = connector.continueSession.mock.calls.find( ( [ id ] ) => id === 'session-1' )![ 2 ]!
		.turnId!;
	const idB = connector.continueSession.mock.calls.find( ( [ id ] ) => id === 'session-2' )![ 2 ]!
		.turnId!;
	const finish = ( sessionId: string, turnId: string ) =>
		connector.emit( 'onAgentEvent', {
			sessionId,
			runId: `run-${ sessionId }`,
			event: {
				type: 'turn.completed',
				sessionId,
				timestamp: new Date().toISOString(),
				status: 'success',
				turnId,
				edits: 1,
			},
		} );
	await act( async () => finish( 'session-2', idA ) );
	expect( connector.trackEvent ).not.toHaveBeenCalledWith(
		TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
		expect.anything()
	);
	await act( async () => finish( 'session-2', idB ) );
	expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED, {
		...b,
		turn_id: idB,
		completion_kind: 'ai_edit',
	} );
	await act( async () => finish( 'session-1', idA ) );
	expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED, {
		...a,
		turn_id: idA,
		completion_kind: 'ai_edit',
	} );
} );

it( 'consumes a steering acknowledgement once without starting another turn', async () => {
	const { connector, queryClient } = await setup();
	const acknowledgement = deferred< boolean >();
	connector.steerAgentRun.mockReturnValue( acknowledgement.promise );
	act( () => connector.emit( 'onAgentEvent', started( 'steer-run' ) ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Steer' } ) );
	await waitFor( () => expect( connector.steerAgentRun ).toHaveBeenCalledOnce() );
	const id = connector.steerAgentRun.mock.calls[ 0 ][ 1 ];
	expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '1' );
	act( () =>
		connector.emit(
			'onAgentEvent',
			event( 'steer-run', {
				type: 'steer.result',
				timestamp: new Date().toISOString(),
				id,
				delivered: true,
				prompt: { source: 'steer', text: 'Queued follow-up' },
			} )
		)
	);
	await act( async () => acknowledgement.resolve( true ) );
	act( () => connector.emit( 'onAgentEvent', exited( 'steer-run' ) ) );
	await waitFor( () => expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '0' ) );
	expect( connector.continueSession ).not.toHaveBeenCalled();
	expect(
		queryClient
			.getQueryData< LoadedAiSession >( [ ...SESSIONS_QUERY_KEY, 'session-1' ] )
			?.entries.some(
				( entry ) =>
					entry.type === 'custom' &&
					entry.customType === 'studio.user_prompt' &&
					( entry.data as { source?: string } )?.source === 'steer'
			)
	).toBe( true );
} );

it( 'returns an undelivered steer to the queue after a successful run without pausing it', async () => {
	const { connector } = await setup();
	connector.steerAgentRun.mockReturnValue( new Promise( () => {} ) );
	act( () => connector.emit( 'onAgentEvent', started( 'pending-steer' ) ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Steer' } ) );
	await waitFor( () => expect( connector.steerAgentRun ).toHaveBeenCalledOnce() );
	act( () => connector.emit( 'onAgentEvent', exited( 'pending-steer' ) ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	expect( screen.getByTestId( 'queue-paused' ) ).toHaveTextContent( 'false' );
} );

it( 'keeps one saved correction when its acknowledgement arrives after a refetch', async () => {
	const { connector, queryClient } = await setup();
	const key = [ ...SESSIONS_QUERY_KEY, 'session-1' ];
	const saved: SessionEntry = {
		type: 'custom',
		id: 'saved-correction',
		parentId: null,
		timestamp: new Date().toISOString(),
		customType: 'studio.user_prompt',
		data: { source: 'steer', inputId: 'correction-id', text: 'Use a shorter heading.' },
	};
	act( () => {
		connector.emit( 'onAgentEvent', started( 'steer-run' ) );
		queryClient.setQueryData( key, { ...session(), entries: [ saved ] } );
		for ( let index = 0; index < 2; index++ )
			connector.emit(
				'onAgentEvent',
				event( 'steer-run', {
					type: 'steer.result',
					timestamp: new Date().toISOString(),
					id: 'correction-id',
					delivered: true,
					prompt: { source: 'steer', text: 'Use a shorter heading.' },
				} )
			);
	} );
	expect( queryClient.getQueryData< LoadedAiSession >( key )?.entries ).toEqual( [ saved ] );
} );

it( 'does not resend a manually dispatched item when Resume races its acknowledgement', async () => {
	const { connector } = await setup();
	const start = deferred< { runId: string } >();
	connector.continueSession.mockReturnValueOnce( start.promise );
	act( () => connector.emit( 'onAgentEvent', started( 'original' ) ) );
	const click = ( name: string ) => fireEvent.click( screen.getByRole( 'button', { name } ) );
	click( 'Queue' );
	click( 'Queue' );
	click( 'Stop' );
	act( () => connector.emit( 'onAgentEvent', exited( 'original' ) ) );
	click( 'Send queued' );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	act( () => connector.emit( 'onAgentEvent', started( 'manual' ) ) );
	click( 'Resume' );
	act( () => connector.emit( 'onAgentEvent', exited( 'manual' ) ) );
	await act( async () => start.resolve( { runId: 'manual' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
	const ids = connector.continueSession.mock.calls.map( ( [ , , options ] ) => options?.turnId );
	expect( new Set( ids ).size ).toBe( 2 );
} );

it( 'retains a failed queued submission and requires Resume instead of cascading failures', async () => {
	const { connector } = await setup();
	connector.continueSession.mockRejectedValue( new Error( 'Disconnected' ) );
	act( () => connector.emit( 'onAgentEvent', started( 'queue-run' ) ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
	await waitFor( () => expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '3' ) );
	act( () => connector.emit( 'onAgentEvent', exited( 'queue-run' ) ) );
	await waitFor( () => expect( screen.getByTestId( 'queue-paused' ) ).toHaveTextContent( 'true' ) );
	expect( connector.continueSession ).toHaveBeenCalledTimes( 1 );
	expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '3' );
} );

it.each( [ 'Resume', 'Send queued' ] )(
	'recognizes a saved turn after a lost acknowledgement via %s',
	async ( action ) => {
		const { connector } = await setup();
		connector.continueSession.mockImplementation( async ( _sessionId, prompt, options ) => {
			connector.state.sessions[ 0 ].entries.push( {
				type: 'custom',
				id: 'saved-queued-turn',
				parentId: null,
				timestamp: new Date().toISOString(),
				customType: 'studio.user_prompt',
				data: { source: 'prompt', text: prompt, inputId: options?.turnId },
			} as SessionEntry );
			throw new Error( 'Connection lost after submission' );
		} );
		act( () => connector.emit( 'onAgentEvent', started( 'queue-run' ) ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue' } ) );
		await waitFor( () => expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '1' ) );
		act( () => connector.emit( 'onAgentEvent', exited( 'queue-run' ) ) );
		await waitFor( () =>
			expect( screen.getByTestId( 'queue-paused' ) ).toHaveTextContent( 'true' )
		);
		fireEvent.click( screen.getByRole( 'button', { name: action } ) );
		await waitFor( () => expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '0' ) );
		expect( connector.continueSession ).toHaveBeenCalledOnce();
	}
);

it( 'does not resend a consumed correction after its HTTP acknowledgement was lost', async () => {
	const { connector } = await setup();
	let reject!: ( error: Error ) => void;
	connector.steerAgentRun.mockReturnValue(
		new Promise( ( _resolve, fail ) => {
			reject = fail;
		} )
	);
	act( () => connector.emit( 'onAgentEvent', started( 'lost-ack' ) ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Steer' } ) );
	await waitFor( () => expect( connector.steerAgentRun ).toHaveBeenCalledOnce() );
	const id = connector.steerAgentRun.mock.calls[ 0 ][ 1 ];
	connector.state.sessions[ 0 ].entries.push( {
		type: 'custom',
		id: 'saved-steer',
		parentId: null,
		timestamp: new Date().toISOString(),
		customType: 'studio.user_prompt',
		data: { source: 'steer', text: 'Queued follow-up', inputId: id },
	} as SessionEntry );
	await act( async () => reject( new Error( 'Connection lost' ) ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Resume' } ) );
	act( () => connector.emit( 'onAgentEvent', exited( 'lost-ack' ) ) );
	await waitFor( () => expect( screen.getByTestId( 'queue-count' ) ).toHaveTextContent( '0' ) );
	expect( connector.continueSession ).not.toHaveBeenCalled();
} );
