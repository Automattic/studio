import { __ } from '@wordpress/i18n';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { getAgentEndFailure } from '@studio/agent/protocol/errors';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { getStudioToolProgress } from '@studio/agent/protocol/tool-progress';
import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { replaceEqualDeep, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { CONNECTING_ENTRY_ID } from '@/data/live-site-connection';
import { getAccountJourney, completeAccountJourney } from '@/data/account-analytics';
import { dismissToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { ASSISTANT_QUOTA_QUERY_KEY } from '@/data/queries/use-assistant-quota';
import { primeSessionQueryData, SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import {
	GLOBAL_SKILLS_QUERY_KEY,
	SITE_AGENT_FILES_QUERY_KEY,
} from '@/data/queries/use-site-agent-files';
import { AgentRunContext, type AgentRunStore } from './context';
import { QueueDispatchers } from './queue-dispatchers';
import { persistChatQueues } from './queue-persistence';
import {
	createSessionStateStore,
	getSubmittedInputIds,
	initialAgentRunState,
	OPTIMISTIC_QUESTION_ID_PREFIX,
	type AgentRunAction,
	type QueuedPrompt,
	type SendMessageOptions,
} from './store';
import { streamingReplyEntry, type StreamingReply } from './streaming-reply';
import type {
	AgentEvent,
	AgentRunEvent,
	LoadedAiSession,
	SessionEntry,
	StudioCustomEntry,
} from '@/data/core';
import type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';
import type { AuthAnalytics } from '@studio/common/lib/auth-tracks';

// The entry a turn has while it saves its checkpoint.
const CHECKPOINT_SAVING_ENTRY_ID = 'checkpoint-saving';

function nowIso(): string {
	return new Date().toISOString();
}

// Optimistic entry id; the next refetch replaces it with the disk-backed one.
function shortEntryId(): string {
	return Math.random().toString( 36 ).slice( 2, 10 );
}

function replaceEntry( entries: SessionEntry[], entry: SessionEntry ): SessionEntry[] {
	return entries.some( ( candidate ) => candidate.id === entry.id )
		? entries.map( ( candidate ) => ( candidate.id === entry.id ? entry : candidate ) )
		: [ ...entries, entry ];
}

function getTimestampMs( timestamp: string ): number {
	const parsed = Date.parse( timestamp );
	return Number.isNaN( parsed ) ? Date.now() : parsed;
}

export function AgentRunProvider( { children }: PropsWithChildren ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const [ stateStore ] = useState( createSessionStateStore );
	const accountJourneysRef = useRef(
		new Map< string, { turnId: string; journeys: AuthAnalytics[] } >()
	);
	const subscribedRunIdsBySessionRef = useRef< Map< string, string > >( new Map() );
	const ignoredRunIdsRef = useRef< Set< string > >( new Set() );
	const interruptPendingStartSessionIdsRef = useRef< Set< string > >( new Set() );
	// Bumped by every change to a session's run, so a snapshot of active runs
	// requested before the change doesn't overwrite it when it lands.
	const sessionRevisionsRef = useRef< Map< string, number > >( new Map() );
	const syncActiveRunsRef = useRef( async () => {} );
	const streamingRepliesRef = useRef< Map< string, StreamingReply > >( new Map() );

	const dispatchSession = useCallback(
		( sessionId: string, action: AgentRunAction ) => {
			if ( ! action.type.startsWith( 'queue_' ) ) {
				sessionRevisionsRef.current.set(
					sessionId,
					( sessionRevisionsRef.current.get( sessionId ) ?? 0 ) + 1
				);
			}
			stateStore.dispatch( sessionId, action );
		},
		[ stateStore ]
	);

	const reconcileQueue = useCallback(
		async ( sessionId: string ) => {
			const revision = sessionRevisionsRef.current.get( sessionId );
			const fresh = await connector.getSession( sessionId );
			const live = stateStore.getState()[ sessionId ];
			if ( live?.phase !== 'idle' || sessionRevisionsRef.current.get( sessionId ) !== revision )
				return false;
			const submitted = getSubmittedInputIds( fresh.entries );
			queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, sessionId ], fresh );
			for ( const item of live.queuedPrompts ) {
				if ( submitted.has( item.id ) )
					dispatchSession( sessionId, { type: 'queue_remove', id: item.id } );
				else if ( item.pendingDelivery )
					dispatchSession( sessionId, {
						type: 'queue_update',
						prompt: { ...item, pendingDelivery: false },
					} );
			}
			return true;
		},
		[ connector, dispatchSession, queryClient, stateStore ]
	);

	const updateCache = useCallback(
		( sessionId: string, updater: ( entries: SessionEntry[] ) => SessionEntry[] ) => {
			queryClient.setQueryData< LoadedAiSession >(
				[ ...SESSIONS_QUERY_KEY, sessionId ],
				( prev ) => {
					if ( ! prev ) {
						return prev;
					}
					const current = prev.entries ?? [];
					const entries = updater( current );
					return entries === current ? prev : { ...prev, entries };
				}
			);
		},
		[ queryClient ]
	);

	const endStreamingReply = useCallback( ( sessionId: string ) => {
		const reply = streamingRepliesRef.current.get( sessionId );
		if ( reply?.frame !== undefined ) {
			cancelAnimationFrame( reply.frame );
		}
		streamingRepliesRef.current.delete( sessionId );
		return reply;
	}, [] );

	useEffect( () => persistChatQueues( stateStore, connector ), [ connector, stateStore ] );

	useEffect( () => {
		let cancelled = false;
		let snapshotVersion = 0;

		// Applies the snapshot only to sessions no live event changed while it
		// was in flight, and only if no newer snapshot was requested since.
		const syncActiveRuns = async () => {
			const version = ++snapshotVersion;
			const revisions = new Map( sessionRevisionsRef.current );
			const unchanged = ( sessionId: string ) =>
				( revisions.get( sessionId ) ?? 0 ) ===
				( sessionRevisionsRef.current.get( sessionId ) ?? 0 );
			let runs: ActiveAgentRun[];
			try {
				runs = await connector.getActiveAgentRuns();
			} catch {
				// A failed snapshot should not break normal live event handling.
				return;
			}
			if ( cancelled || version !== snapshotVersion ) {
				return;
			}
			const activeSessionIds = new Set( runs.map( ( run ) => run.sessionId ) );
			// A known run missing from the snapshot ended while events were lost.
			for ( const [ sessionId, state ] of Object.entries( stateStore.getState() ) ) {
				if ( ! state.runId || activeSessionIds.has( sessionId ) || ! unchanged( sessionId ) ) {
					continue;
				}
				subscribedRunIdsBySessionRef.current.delete( sessionId );
				ignoredRunIdsRef.current.delete( state.runId );
				dispatchSession( sessionId, { type: 'run_ended' } );
			}
			for ( const run of runs ) {
				if ( ! unchanged( run.sessionId ) ) {
					continue;
				}
				subscribedRunIdsBySessionRef.current.set( run.sessionId, run.runId );
				dispatchSession( run.sessionId, {
					type: 'hydrate_active_run',
					runId: run.runId,
					startedAt: run.startedAt,
					interrupting: run.phase === 'interrupting',
					pendingQuestions: run.pendingQuestions,
					pendingAnswers: run.pendingAnswers,
					questionRequestId: run.questionRequestId,
				} );
			}
		};

		syncActiveRunsRef.current = syncActiveRuns;
		void syncActiveRuns();
		const unsubscribe = connector.onConnectionRestored?.( () => {
			void syncActiveRuns();
			// Chats and the credit balance may have moved on while disconnected.
			void queryClient.invalidateQueries(
				{ queryKey: SESSIONS_QUERY_KEY },
				{ cancelRefetch: false }
			);
			void queryClient.invalidateQueries( { queryKey: ASSISTANT_QUOTA_QUERY_KEY } );
		} );
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [ connector, dispatchSession, queryClient, stateStore ] );

	useEffect( () => {
		const endRun = ( sessionId: string ) => {
			subscribedRunIdsBySessionRef.current.delete( sessionId );
			endStreamingReply( sessionId );
			// The finished run consumed AI credits; refresh the balance shown
			// in the composer and in Settings → Usage.
			void queryClient.invalidateQueries( { queryKey: ASSISTANT_QUOTA_QUERY_KEY } );
			// The run may have saved or changed a skill, which the `/` menu and Settings list.
			void queryClient.invalidateQueries( { queryKey: GLOBAL_SKILLS_QUERY_KEY } );
			void queryClient.invalidateQueries( { queryKey: SITE_AGENT_FILES_QUERY_KEY } );
			void queryClient.invalidateQueries(
				{ queryKey: SESSIONS_QUERY_KEY, exact: true },
				{ cancelRefetch: false }
			);
			void queryClient.invalidateQueries( {
				queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ],
				exact: true,
			} );
			dispatchSession( sessionId, { type: 'run_ended' } );
		};

		return connector.onAgentEvent( ( payload: AgentRunEvent ) => {
			const exited =
				payload.event.type === 'run.exited' || payload.event.type === 'run.interrupted';
			if ( ignoredRunIdsRef.current.has( payload.runId ) ) {
				if ( exited ) {
					if ( payload.event.type === 'run.exited' )
						ignoredRunIdsRef.current.delete( payload.runId );
					if ( stateStore.getState()[ payload.sessionId ]?.runId === payload.runId ) {
						endRun( payload.sessionId );
					}
				}
				return;
			}

			const subscribedRunId = subscribedRunIdsBySessionRef.current.get( payload.sessionId );
			if ( subscribedRunId && payload.runId !== subscribedRunId ) {
				return;
			}

			const event: AgentEvent = payload.event;

			switch ( event.type ) {
				case 'run.started':
					dismissToast( `chat-error-${ payload.sessionId }` );
					subscribedRunIdsBySessionRef.current.set( payload.sessionId, payload.runId );
					dispatchSession( payload.sessionId, {
						type: 'hydrate_active_run',
						runId: payload.runId,
						startedAt: getTimestampMs( event.timestamp ),
						interrupting: false,
					} );
					return;
				case 'error':
					toast.error( __( 'Chat encountered an error' ), {
						id: `chat-error-${ payload.sessionId }`,
						description: event.message,
					} );
					return;
				case 'turn.completed': {
					if ( event.status === 'error' || event.status === 'max_turns' )
						dispatchSession( payload.sessionId, {
							type: 'queue_pause',
							reason: 'error',
						} );
					const captured = accountJourneysRef.current.get( payload.sessionId );
					if ( captured && event.turnId && event.turnId !== captured.turnId ) return;
					if ( captured && event.turnId === captured.turnId ) {
						if ( event.status === 'success' )
							for ( const journey of captured.journeys )
								completeAccountJourney( connector, journey, {
									completion_kind:
										event.edits !== undefined &&
										Number.isSafeInteger( event.edits ) &&
										event.edits > 0
											? 'ai_edit'
											: 'ai_response',
									turn_id: captured.turnId,
								} );
						accountJourneysRef.current.delete( payload.sessionId );
					}
					dispatchSession( payload.sessionId, { type: 'turn_completed' } );
					return;
				}
				case 'run.interrupting':
					dispatchSession( payload.sessionId, { type: 'interrupt_requested' } );
					return;
				case 'run.exited':
				case 'run.interrupted': {
					accountJourneysRef.current.delete( payload.sessionId );
					if ( event.type === 'run.interrupted' || event.status === 'error' )
						dispatchSession( payload.sessionId, {
							type: 'queue_pause',
							reason: event.type === 'run.interrupted' ? 'stopped' : 'error',
						} );
					if ( event.type === 'run.interrupted' ) {
						// Synthetic studio.turn_closed for immediate "Interrupted
						// by you" rendering; the CLI also writes a real one.
						updateCache( payload.sessionId, ( entries ) => [
							...entries,
							{
								type: 'custom',
								id: shortEntryId(),
								parentId: null,
								timestamp: event.timestamp,
								customType: 'studio.turn_closed',
								data: { status: 'interrupted' },
							} as SessionEntry,
						] );
					}
					endRun( payload.sessionId );
					return;
				}
				case 'message': {
					const inner = event.message;
					// A failed turn only surfaces through its final `agent_end` —
					// the errored assistant message usually has no text content and
					// no `error` transport event is emitted. Synthesize the
					// `studio.turn_closed` error entry for immediate in-flow
					// rendering; the CLI also writes a real one that replaces this
					// on the post-run refetch.
					const failure = getAgentEndFailure( inner );
					if ( failure ) {
						updateCache( payload.sessionId, ( entries ) => [
							...entries,
							{
								type: 'custom',
								id: shortEntryId(),
								parentId: null,
								timestamp: event.timestamp,
								customType: 'studio.turn_closed',
								data: { status: 'error', errorMessage: failure.message },
							} as SessionEntry,
						] );
						return;
					}
					if ( inner.type === 'message_update' && inner.message.role === 'assistant' ) {
						const { sessionId } = payload;
						const reply = streamingRepliesRef.current.get( sessionId );
						if ( ! reply ) {
							const started = {
								entryId: shortEntryId(),
								timestamp: event.timestamp,
								message: inner.message,
							};
							streamingRepliesRef.current.set( sessionId, started );
							updateCache( sessionId, ( entries ) => [
								...entries,
								streamingReplyEntry( started ),
							] );
							return;
						}
						reply.message = inner.message;
						// Updates arrive per token; one transcript update per frame is enough.
						reply.frame ??= requestAnimationFrame( () => {
							reply.frame = undefined;
							updateCache( sessionId, ( entries ) =>
								replaceEntry( entries, streamingReplyEntry( reply ) )
							);
						} );
						return;
					}
					if ( inner.type === 'message_end' && inner.message.role === 'assistant' ) {
						const reply = endStreamingReply( payload.sessionId );
						updateCache( payload.sessionId, ( entries ) =>
							replaceEntry( entries, {
								type: 'message',
								pendingPersistence: true,
								id: reply?.entryId ?? shortEntryId(),
								parentId: null,
								timestamp: event.timestamp,
								message: inner.message,
							} as unknown as SessionEntry )
						);
					} else if ( inner.type === 'turn_end' ) {
						const toolResults = inner.toolResults;
						if ( Array.isArray( toolResults ) && toolResults.length > 0 ) {
							updateCache( payload.sessionId, ( entries ) => [
								...entries,
								...toolResults.map(
									( tr ) =>
										( {
											type: 'message',
											id: shortEntryId(),
											parentId: null,
											timestamp: event.timestamp,
											message: tr,
										} ) as unknown as SessionEntry
								),
							] );
						}
					} else if ( inner.type === 'tool_execution_update' ) {
						const progress = getStudioToolProgress( inner.partialResult );
						if ( progress?.message.trim() ) {
							const data = { message: progress.message, toolCallId: inner.toolCallId };
							// Only the latest progress is shown, and a long upload reports it many
							// times a second, so it replaces the previous one rather than piling up.
							updateCache( payload.sessionId, ( entries ) => {
								const last = entries[ entries.length - 1 ];
								const previous =
									last && isStudioCustomEntryOfType( last, 'studio.tool_progress' )
										? last
										: undefined;
								if (
									previous?.data?.message === data.message &&
									previous.data.toolCallId === data.toolCallId
								) {
									return entries;
								}
								return [
									...( previous ? entries.slice( 0, -1 ) : entries ),
									{
										type: 'custom',
										id: shortEntryId(),
										parentId: null,
										timestamp: event.timestamp,
										customType: 'studio.tool_progress',
										data,
									} as SessionEntry,
								];
							} );
						}
					}
					return;
				}
				case 'steer.result':
					if ( event.delivered )
						dispatchSession( payload.sessionId, { type: 'queue_remove', id: event.id } );
					if ( event.delivered && event.prompt )
						updateCache( payload.sessionId, ( entries ) =>
							getSubmittedInputIds( entries ).has( event.id )
								? entries
								: replaceEntry( entries, {
										type: 'custom',
										id: event.id,
										parentId: null,
										timestamp: event.timestamp,
										customType: 'studio.user_prompt',
										data: { ...event.prompt, inputId: event.id },
								  } as SessionEntry )
						);
					return;
				case 'site.connecting':
					// Until the turn has reached its live site, the turn says it is connecting rather
					// than working: the progress a turn shows until something replaces it.
					updateCache( payload.sessionId, ( entries ) => {
						const others = entries.filter( ( entry ) => entry.id !== CONNECTING_ENTRY_ID );
						return event.connecting
							? [
									...others,
									{
										type: 'custom',
										id: CONNECTING_ENTRY_ID,
										parentId: null,
										timestamp: event.timestamp,
										customType: 'studio.tool_progress',
										data: { message: __( 'Connecting' ) },
									} as SessionEntry,
							  ]
							: others;
					} );
					return;
				case 'checkpoint.saving': {
					const { saving } = event;
					updateCache( payload.sessionId, ( entries ) => {
						const others = entries.filter( ( entry ) => entry.id !== CHECKPOINT_SAVING_ENTRY_ID );
						return saving
							? [
									...others,
									{
										type: 'custom',
										id: CHECKPOINT_SAVING_ENTRY_ID,
										parentId: null,
										timestamp: event.timestamp,
										customType: 'studio.checkpoint_saving',
										data: saving,
									} as SessionEntry,
							  ]
							: others;
					} );
					return;
				}
				case 'chat.artifact':
					updateCache( payload.sessionId, ( entries ) => [
						...entries,
						{
							type: 'custom',
							id: shortEntryId(),
							parentId: null,
							timestamp: event.timestamp,
							customType: 'studio.chat_artifact',
							data: event.artifact,
						} as SessionEntry,
					] );
					return;
				case 'question.asked': {
					if (
						event.questions.length === 0 ||
						( event.questionRequestId &&
							stateStore.getState()[ payload.sessionId ]?.questionRequestId ===
								event.questionRequestId )
					)
						return;
					const batchId = event.questionRequestId ?? shortEntryId();
					updateCache( payload.sessionId, ( entries ) => [
						...entries,
						...event.questions.map(
							( q, index ) =>
								( {
									type: 'custom',
									id: OPTIMISTIC_QUESTION_ID_PREFIX + batchId + ':' + index,
									parentId: null,
									timestamp: event.timestamp,
									customType: 'studio.agent_question',
									data: event.endsTurn ? { ...q, endsTurn: true } : q,
								} ) as SessionEntry
						),
					] );
					// The turn ends with these questions, so no run waits for an answer.
					if ( event.endsTurn ) return;
					dispatchSession( payload.sessionId, {
						type: 'questions_added',
						questions: event.questions,
						questionRequestId: event.questionRequestId,
					} );
					return;
				}
			}
		} );
	}, [ connector, dispatchSession, endStreamingReply, queryClient, stateStore, updateCache ] );

	const startRun = useCallback(
		async ( sessionId: string, prompt: string, options: SendMessageOptions = {} ) => {
			const summary = queryClient.getQueryData< LoadedAiSession >( [
				...SESSIONS_QUERY_KEY,
				sessionId,
			] )?.summary;
			const ownerSiteId = summary?.ownerSiteId;
			const turnId = options.turnId ?? crypto.randomUUID();
			accountJourneysRef.current.set( sessionId, {
				turnId,
				journeys: [
					getAccountJourney( connector, 'build', ownerSiteId ) ??
						getAccountJourney( connector, 'build' ),
					...( options.visualAnnotations?.length
						? [ getAccountJourney( connector, 'annotate', ownerSiteId ) ]
						: [] ),
				].filter( ( journey ): journey is AuthAnalytics => !! journey ),
			} );
			const displayMessage = options.displayMessage ?? prompt;
			const images = options.images ?? [];
			const files = options.files ?? [];
			const visualAnnotations = options.visualAnnotations;
			const reply = options.reply;
			// Synchronous, so a second send in the same tick queues behind this one.
			dispatchSession( sessionId, {
				type: 'send_pending',
				startedAt: Date.now(),
				pendingFirstMessage: !! summary && ! summary.firstPrompt,
			} );
			const revision = sessionRevisionsRef.current.get( sessionId );
			await queryClient.cancelQueries( { queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ] } );

			const optimisticEntry: SessionEntry = {
				type: 'custom',
				id: turnId,
				parentId: null,
				timestamp: nowIso(),
				customType: 'studio.user_prompt',
				data: {
					text: displayMessage,
					source: 'prompt',
					inputId: turnId,
					...( reply ? { reply } : {} ),
					attachments: buildChatAttachmentSummaries( images, files ),
					visualAnnotations,
				},
			} as SessionEntry;
			updateCache( sessionId, ( entries ) => [ ...entries, optimisticEntry ] );

			try {
				dismissToast( `chat-send-${ sessionId }` );
				const { runId: newRunId } = await connector.continueSession( sessionId, prompt, {
					turnId,
					displayMessage,
					images,
					files,
					visualAnnotations,
					...( reply ? { reply } : {} ),
				} );
				if ( summary && ! summary.firstPrompt ) {
					const current =
						queryClient.getQueryData< LoadedAiSession >( [ ...SESSIONS_QUERY_KEY, sessionId ] )
							?.summary ?? summary;
					primeSessionQueryData( queryClient, {
						...current,
						firstPrompt: current.firstPrompt || displayMessage,
						updatedAt: nowIso(),
					} );
				}
				if ( interruptPendingStartSessionIdsRef.current.has( sessionId ) ) {
					interruptPendingStartSessionIdsRef.current.delete( sessionId );
					ignoredRunIdsRef.current.add( newRunId );
					dispatchSession( sessionId, {
						type: 'hydrate_active_run',
						runId: newRunId,
						startedAt: Date.now(),
						interrupting: true,
					} );
					void connector.interruptAgentRun( newRunId ).catch( ( error ) =>
						toast.error( __( 'Couldn’t stop the response' ), {
							description: getErrorMessage( error ),
						} )
					);
					return;
				}
				// The run's own events can beat the acknowledgement, even its exit.
				if ( sessionRevisionsRef.current.get( sessionId ) !== revision ) {
					return;
				}
				dispatchSession( sessionId, {
					type: 'send_start',
					runId: newRunId,
					startedAt: Date.now(),
				} );
				subscribedRunIdsBySessionRef.current.set( sessionId, newRunId );
			} catch ( err ) {
				const stoppedBeforeStart = interruptPendingStartSessionIdsRef.current.delete( sessionId );
				if (
					sessionRevisionsRef.current.get( sessionId ) !== revision &&
					( ! stoppedBeforeStart || stateStore.getState()[ sessionId ]?.runId )
				)
					return;
				accountJourneysRef.current.delete( sessionId );
				updateCache( sessionId, ( entries ) => {
					const idx = entries.lastIndexOf( optimisticEntry );
					if ( idx === -1 ) return entries;
					return [ ...entries.slice( 0, idx ), ...entries.slice( idx + 1 ) ];
				} );
				dispatchSession( sessionId, { type: 'run_ended' } );
				toast.error( __( 'Couldn’t send the message' ), {
					description: getErrorMessage( err ),
					id: `chat-send-${ sessionId }`,
				} );
				throw err;
			}
		},
		[ connector, dispatchSession, queryClient, updateCache, stateStore ]
	);

	const startQueuedPrompt = useCallback(
		async ( sessionId: string, item: QueuedPrompt ) => {
			const live = stateStore.getState()[ sessionId ];
			if (
				live?.phase !== 'idle' ||
				live.queueSubmissionId ||
				live.editingQueuedPromptId === item.id ||
				item.pendingDelivery
			)
				return;
			const index = live.queuedPrompts.indexOf( item );
			if ( index < 0 ) return;
			dispatchSession( sessionId, { type: 'queue_submit', id: item.id } );
			try {
				await startRun( sessionId, item.prompt, { ...item, turnId: item.id } );
				dispatchSession( sessionId, { type: 'queue_submission_ended', id: item.id } );
			} catch {
				dispatchSession( sessionId, { type: 'queue_restore', prompt: item, index } );
			}
		},
		[ dispatchSession, startRun, stateStore ]
	);

	const submitAnswers = useCallback(
		( runId: string, answers: Record< string, string >, requestId?: string ) =>
			requestId
				? connector.answerAgentQuestion( runId, answers, requestId )
				: connector.answerAgentQuestion( runId, answers ),
		[ connector ]
	);
	const interrupt = useCallback(
		async ( sessionId: string ) => {
			const state = stateStore.getState()[ sessionId ] ?? initialAgentRunState;
			if ( state.phase === 'idle' ) {
				return;
			}
			if ( state.isInterrupting ) {
				if ( state.runId ) {
					await connector.interruptAgentRun( state.runId );
				}
				void syncActiveRunsRef.current();
				return;
			}
			// A run blocked on `ask_user` is killed mid-call, so settle the call
			// first. Without a result the model treats the question UI as broken
			// and falls back to prose for the rest of the session.
			if ( state.runId && ! state.sendingAnswers && state.pendingQuestions.length > 0 ) {
				const answers = { ...state.pendingAnswers };
				for ( const pending of state.pendingQuestions ) {
					if ( typeof answers[ pending.question ] !== 'string' ) {
						answers[ pending.question ] = STOPPED_WITHOUT_ANSWER;
					}
				}
				// A stale question or failed acknowledgement must not prevent Stop.
				await submitAnswers( state.runId, answers, state.questionRequestId ).catch(
					() => undefined
				);
				if ( stateStore.getState()[ sessionId ]?.runId !== state.runId ) return;
			}
			const interruptedRunId = state.runId;
			if ( interruptedRunId ) {
				ignoredRunIdsRef.current.add( interruptedRunId );
			} else {
				interruptPendingStartSessionIdsRef.current.add( sessionId );
			}
			subscribedRunIdsBySessionRef.current.delete( sessionId );
			endStreamingReply( sessionId );
			if ( interruptedRunId )
				updateCache( sessionId, ( entries ) => [
					...entries,
					{
						type: 'custom',
						id: shortEntryId(),
						parentId: null,
						timestamp: nowIso(),
						customType: 'studio.turn_closed',
						data: { status: 'interrupted' },
					} as SessionEntry,
				] );
			dispatchSession( sessionId, { type: 'interrupt_requested' } );
			if ( interruptedRunId ) {
				await connector.interruptAgentRun( interruptedRunId );
				// The agent ignores a run it no longer has, so check that the run is still going.
				void syncActiveRunsRef.current();
			}
		},
		[ connector, dispatchSession, endStreamingReply, stateStore, updateCache, submitAnswers ]
	);

	// The transcript reads the highlight straight off the cached entry, so a pick
	// and its retraction both have to land there as well as in the reducer.
	const setCachedSelectedLabel = useCallback(
		( sessionId: string, question: string, answer: string | undefined ) => {
			updateCache( sessionId, ( entries ) => {
				let targetIndex = -1;
				for ( let index = entries.length - 1; index >= 0; index -= 1 ) {
					const entry = entries[ index ];
					if ( entry.type !== 'custom' || entry.customType !== 'studio.agent_question' ) {
						continue;
					}
					const data = ( entry as StudioCustomEntry< 'studio.agent_question' > ).data;
					if ( data?.question === question ) {
						targetIndex = index;
						break;
					}
				}
				if ( targetIndex === -1 ) {
					return entries;
				}
				return entries.map( ( entry, index ) => {
					if ( index !== targetIndex ) {
						return entry;
					}
					const questionEntry = entry as StudioCustomEntry< 'studio.agent_question' >;
					return {
						...questionEntry,
						data: {
							...questionEntry.data,
							selectedLabel: answer,
						},
					} as SessionEntry;
				} );
			} );
		},
		[ updateCache ]
	);

	const answerQuestions = useCallback(
		async ( sessionId: string, updates: Record< string, string > ) => {
			const state = stateStore.getState()[ sessionId ];
			if (
				! state?.runId ||
				state.sendingAnswers ||
				! Object.keys( updates ).length ||
				Object.keys( updates ).some(
					( question ) => ! state.pendingQuestions.some( ( q ) => q.question === question )
				)
			)
				return false;
			const answers = { ...state.pendingAnswers, ...updates };
			const complete = state.pendingQuestions.every(
				( q ) => typeof answers[ q.question ] === 'string'
			);
			dispatchSession( sessionId, { type: 'batch_sending' } );
			const isCurrent = () => {
				const current = stateStore.getState()[ sessionId ];
				return (
					current?.runId === state.runId &&
					current.sendingAnswers &&
					current.pendingQuestions === state.pendingQuestions &&
					current.phase === 'running'
				);
			};
			try {
				await submitAnswers( state.runId, updates, state.questionRequestId );
				if ( isCurrent() && ! complete ) {
					for ( const [ question, answer ] of Object.entries( updates ) )
						dispatchSession( sessionId, { type: 'question_answered', question, answer } );
				} else if ( isCurrent() ) {
					for ( const [ question, answer ] of Object.entries( answers ) )
						setCachedSelectedLabel( sessionId, question, answer );
					dispatchSession( sessionId, { type: 'batch_dispatched' } );
				}
				return true;
			} catch ( error ) {
				if ( ! isCurrent() ) return false;
				// The host may have applied the answer before the connection dropped.
				const runs = await connector.getActiveAgentRuns().catch( () => undefined );
				if ( ! isCurrent() ) return false;
				const active = runs?.find( ( run ) => run.runId === state.runId );
				const pending = active?.pendingQuestions;
				if (
					! complete &&
					active?.questionRequestId === state.questionRequestId &&
					Object.entries( updates ).every(
						( [ key, value ] ) => active?.pendingAnswers?.[ key ] === value
					)
				) {
					for ( const [ question, answer ] of Object.entries( updates ) )
						dispatchSession( sessionId, { type: 'question_answered', question, answer } );
					return true;
				}
				if ( runs && state.questionRequestId && ! active ) {
					dispatchSession( sessionId, { type: 'run_ended' } );
					void queryClient.invalidateQueries( { queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ] } );
					return false;
				}
				if (
					pending &&
					( active?.questionRequestId !== state.questionRequestId ||
						replaceEqualDeep( state.pendingQuestions, pending ) !== state.pendingQuestions )
				) {
					dispatchSession( sessionId, { type: 'batch_dispatched' } );
					if ( pending.length )
						dispatchSession( sessionId, {
							type: 'questions_added',
							questions: pending,
							questionRequestId: active?.questionRequestId,
						} );
					void queryClient.invalidateQueries( { queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ] } );
					return false;
				}
				dispatchSession( sessionId, {
					type: 'batch_dispatch_failed',
					questions: state.pendingQuestions,
					answers: state.pendingAnswers,
				} );
				toast.error( __( 'Couldn’t send the answers' ), {
					description: getErrorMessage( error ),
				} );
				return false;
			}
		},
		[ connector, dispatchSession, stateStore, queryClient, setCachedSelectedLabel, submitAnswers ]
	);
	// Arming a free-form reply retracts the pick it replaces, so the batch stays
	// open until the typed answer lands.
	const clearQuestionAnswer = useCallback(
		( sessionId: string, question: string ) => {
			setCachedSelectedLabel( sessionId, question, undefined );
			dispatchSession( sessionId, { type: 'question_answer_cleared', question } );
		},
		[ dispatchSession, setCachedSelectedLabel ]
	);
	const dismissUnansweredQuestions = useCallback(
		async ( sessionId: string ) => {
			const state = stateStore.getState()[ sessionId ];
			if ( ! state?.runId || state.isInterrupting || ! state.pendingQuestions.length ) return;
			const answers = { ...state.pendingAnswers };
			for ( const { question } of state.pendingQuestions ) {
				answers[ question ] ??= SKIPPED_QUESTION;
			}
			if ( ! ( await answerQuestions( sessionId, answers ) ) ) {
				throw new Error( __( 'Couldn’t send the answers' ) );
			}
		},
		[ answerQuestions, stateStore ]
	);
	const answerQuestion = useCallback(
		( sessionId: string, question: string, answer: string ) => {
			const state = stateStore.getState()[ sessionId ] ?? initialAgentRunState;
			if ( ! state.runId ) {
				return;
			}
			const nextAnswers = { ...state.pendingAnswers, [ question ]: answer };
			// A single decision can be sent immediately. The existing multi-question
			// form still allows revising earlier picks before it submits the batch.
			if (
				state.pendingQuestions.every( ( q ) => typeof nextAnswers[ q.question ] === 'string' )
			) {
				void answerQuestions( sessionId, nextAnswers );
			} else {
				setCachedSelectedLabel( sessionId, question, answer );
				dispatchSession( sessionId, { type: 'question_answered', question, answer } );
			}
		},
		[ dispatchSession, answerQuestions, setCachedSelectedLabel, stateStore ]
	);

	const value = useMemo< AgentRunStore >(
		() => ( {
			stateStore,
			dispatchSession,
			reconcileQueue,
			startRun,
			startQueuedPrompt,
			interrupt,
			answerQuestion,
			dismissUnansweredQuestions,
			clearQuestionAnswer,
			syncActiveRuns: () => syncActiveRunsRef.current(),
		} ),
		[
			answerQuestion,
			dismissUnansweredQuestions,
			clearQuestionAnswer,
			dispatchSession,
			interrupt,
			reconcileQueue,
			startRun,
			startQueuedPrompt,
			stateStore,
		]
	);

	return (
		<AgentRunContext.Provider value={ value }>
			<QueueDispatchers />
			{ children }
		</AgentRunContext.Provider>
	);
}
