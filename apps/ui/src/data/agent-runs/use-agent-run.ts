import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { useAgentRunStore } from './context';
import {
	getSubmittedInputIds,
	hasUnansweredQuestion,
	initialAgentRunState,
	type PendingQuestion,
	type QueuedPrompt,
	type QueuePauseReason,
	type SendMessageOptions,
} from './store';

export type { QueuedPrompt, QueuePauseReason } from './store';

interface LiveAgentEvents {
	// Agent loop is working - drives the thinking indicator. Clears at
	// `turn.completed`, before the subprocess has finished winding down.
	isRunning: boolean;
	// Subprocess is still alive - blocks starting a new turn. Clears at
	// `run.exited`/`run.interrupted`, which can lag `turn.completed` by
	// the persist-queue drain time.
	hasActiveRun: boolean;
	// User has clicked Stop and we're waiting for the child to wind down. A
	// second Stop force-kills it; new messages queue until it exits.
	isInterrupting: boolean;
	startedAt: number | null;
	pendingQuestions: PendingQuestion[];
	// Accumulated answers for the current batch, keyed by question text.
	// The user can re-click an option to change their pick until every
	// question is answered, at which point the batch is dispatched.
	pendingAnswers: Record< string, string >;
	// Follow-up prompts the user staged while a turn was in flight. FIFO:
	// the head auto-dispatches when the current run ends.
	queuedPrompts: QueuedPrompt[];
	queuePaused: boolean;
	queuePauseReason: QueuePauseReason | null;
	editingQueuedPromptId?: string;
	editQueuedPrompt: ( id: string ) => void;
	finishEditingQueuedPrompt: ( id: string ) => void;
	steeringAvailable: boolean;
	pauseQueue: () => void;
	resumeQueue: () => void;
	updateQueuedPrompt: ( prompt: QueuedPrompt ) => void;
	reorderQueuedPrompts: ( ids: string[] ) => void;
	sendQueuedPrompt: ( prompt: QueuedPrompt ) => Promise< void >;
	sendMessage: ( prompt: string, options?: SendMessageOptions ) => Promise< void >;
	interrupt: () => Promise< void >;
	answerQuestion: ( question: string, answer: string ) => void;
	clearQuestionAnswer: ( question: string ) => void;
	removeQueuedPrompt: ( id: string ) => void;
}

type SiteAgentActivity = 'idle' | 'working' | 'pending-question';

function newId(): string {
	return crypto.randomUUID();
}

export function useAgentRun( sessionId: string | undefined ): LiveAgentEvents {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const {
		stateStore,
		dispatchSession,
		startRun,
		interrupt: interruptRun,
		answerQuestion: answerRunQuestion,
		clearQuestionAnswer: clearRunQuestionAnswer,
	} = useAgentRunStore();
	// Per-session slices keep their identity while other sessions update, so
	// this only re-renders when this session's state actually changes.
	const state = useSyncExternalStore( stateStore.subscribe, () =>
		sessionId ? stateStore.getState()[ sessionId ] ?? initialAgentRunState : initialAgentRunState
	);
	const { phase, startedAt, isInterrupting, pendingQuestions, pendingAnswers, queuedPrompts } =
		state;

	const sendMessage = useCallback(
		async ( prompt: string, options: SendMessageOptions = {} ) => {
			if ( ! sessionId ) {
				throw new Error( 'No session selected' );
			}
			const live = stateStore.getState()[ sessionId ] ?? initialAgentRunState;
			if (
				connector.steerAgentRun &&
				options.delivery === 'steer' &&
				live.phase === 'running' &&
				live.runId &&
				! live.isInterrupting &&
				! live.pendingQuestions.length
			) {
				const item: QueuedPrompt = {
					...options,
					id: options.turnId ?? newId(),
					prompt,
					pendingDelivery: true,
				};
				dispatchSession( sessionId, {
					type: live.queuedPrompts.some( ( queued ) => queued.id === item.id )
						? 'queue_update'
						: 'queue_append',
					prompt: item,
				} );
				void connector
					.steerAgentRun( live.runId, item.id, { ...options, prompt } )
					.then( ( delivered ) => {
						dispatchSession(
							sessionId,
							delivered
								? { type: 'queue_remove', id: item.id }
								: { type: 'queue_update', prompt: { ...item, pendingDelivery: false } }
						);
					} )
					.catch( () => {
						const queued = stateStore.getState()[ sessionId ]?.queuedPrompts;
						if ( queued?.some( ( prompt ) => prompt.id === item.id ) )
							dispatchSession( sessionId, { type: 'queue_pause', reason: 'error' } );
					} );
				return;
			}
			if (
				live.phase !== 'idle' ||
				!! live.queueSubmissionId ||
				live.pendingQuestions.length > 0 ||
				live.queuedPrompts.length > 0 ||
				live.queuePauseReason !== null
			) {
				const id = options.turnId ?? newId();
				dispatchSession( sessionId, {
					type: live.queuedPrompts.some( ( queued ) => queued.id === id )
						? 'queue_update'
						: 'queue_append',
					prompt: {
						...options,
						id,
						prompt,
					},
				} );
				return;
			}
			await startRun( sessionId, prompt, options );
		},
		[ connector, dispatchSession, stateStore, sessionId, startRun ]
	);

	const interrupt = useCallback( async () => {
		if ( ! sessionId ) {
			return;
		}
		await interruptRun( sessionId );
	}, [ interruptRun, sessionId ] );

	const answerQuestion = useCallback(
		( question: string, answer: string ) => {
			if ( ! sessionId ) {
				return;
			}
			answerRunQuestion( sessionId, question, answer );
		},
		[ answerRunQuestion, sessionId ]
	);

	const clearQuestionAnswer = useCallback(
		( question: string ) => {
			if ( ! sessionId ) {
				return;
			}
			clearRunQuestionAnswer( sessionId, question );
		},
		[ clearRunQuestionAnswer, sessionId ]
	);

	const removeQueuedPrompt = useCallback(
		( id: string ) => {
			if ( ! sessionId ) {
				return;
			}
			dispatchSession( sessionId, { type: 'queue_remove', id } );
		},
		[ dispatchSession, sessionId ]
	);

	return {
		isRunning: phase === 'starting' || phase === 'running',
		hasActiveRun: phase !== 'idle' || !! state.queueSubmissionId,
		isInterrupting,
		startedAt,
		pendingQuestions,
		pendingAnswers,
		queuedPrompts,
		queuePaused: state.queuePauseReason !== null,
		queuePauseReason: state.queuePauseReason,
		editingQueuedPromptId: state.editingQueuedPromptId,
		editQueuedPrompt: ( id ) => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_edit_start', id } );
		},
		finishEditingQueuedPrompt: ( id ) => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_edit_end', id } );
		},
		steeringAvailable:
			!! connector.steerAgentRun &&
			phase === 'running' &&
			!! state.runId &&
			! isInterrupting &&
			! pendingQuestions.length,
		pauseQueue: () => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_pause' } );
		},
		resumeQueue: () => {
			if ( ! sessionId ) return;
			if ( stateStore.getState()[ sessionId ]?.phase !== 'idle' ) {
				dispatchSession( sessionId, { type: 'queue_resume' } );
				return;
			}
			void connector
				.getSession( sessionId )
				.then( ( fresh ) => {
					if ( stateStore.getState()[ sessionId ]?.phase !== 'idle' ) return;
					const submitted = getSubmittedInputIds( fresh.entries );
					queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, sessionId ], fresh );
					for ( const item of stateStore.getState()[ sessionId ].queuedPrompts )
						if ( submitted.has( item.id ) )
							dispatchSession( sessionId, { type: 'queue_remove', id: item.id } );
						else if ( item.pendingDelivery )
							dispatchSession( sessionId, {
								type: 'queue_update',
								prompt: { ...item, pendingDelivery: false },
							} );
					dispatchSession( sessionId, { type: 'queue_resume' } );
				} )
				.catch( ( error ) =>
					toast.error( error instanceof Error ? error.message : String( error ) )
				);
		},
		updateQueuedPrompt: ( prompt ) => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_update', prompt } );
		},
		reorderQueuedPrompts: ( ids ) => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_reorder', ids } );
		},
		sendQueuedPrompt: async ( item ) => {
			if ( ! sessionId ) return;
			const live = stateStore.getState()[ sessionId ] ?? initialAgentRunState;
			if (
				item.pendingDelivery ||
				live.queueSubmissionId ||
				live.editingQueuedPromptId === item.id
			)
				return;
			if ( live.phase === 'idle' ) {
				await startRun( sessionId, item.prompt, { ...item, turnId: item.id } );
				removeQueuedPrompt( item.id );
			} else {
				await sendMessage( item.prompt, { ...item, turnId: item.id, delivery: 'steer' } );
			}
		},
		sendMessage,
		interrupt,
		answerQuestion,
		clearQuestionAnswer,
		removeQueuedPrompt,
	};
}

/** Sessions waiting on the user's answer to a question. */
export function useSessionsNeedingInput(): string[] {
	const { stateStore } = useAgentRunStore();
	// Joined so the snapshot compares by value; a fresh array would re-render forever.
	const ids = useSyncExternalStore( stateStore.subscribe, () =>
		Object.entries( stateStore.getState() )
			.filter( ( [ , state ] ) => hasUnansweredQuestion( state ) )
			.map( ( [ sessionId ] ) => sessionId )
			.join( ' ' )
	);
	return useMemo( () => ( ids ? ids.split( ' ' ) : [] ), [ ids ] );
}

/**
 * Aggregate read-only activity for a site row. Pending questions outrank
 * active work because they need the user's attention; otherwise any
 * starting/running session makes the site read as working.
 */
export function useSiteAgentActivity( sessionIds: string[] ): SiteAgentActivity {
	const { stateStore } = useAgentRunStore();
	return useSyncExternalStore( stateStore.subscribe, () => {
		let hasWorkingSession = false;
		for ( const sessionId of sessionIds ) {
			const state = stateStore.getState()[ sessionId ];
			if ( ! state ) {
				continue;
			}
			if ( hasUnansweredQuestion( state ) ) {
				return 'pending-question';
			}
			if ( state.phase === 'starting' || state.phase === 'running' ) {
				hasWorkingSession = true;
			}
		}
		return hasWorkingSession ? 'working' : 'idle';
	} );
}

/** Whether any of the sessions is running or has prompts queued, so it can't be archived yet. */
export function useSessionsBusy( sessionIds: string[] ): boolean {
	const { stateStore } = useAgentRunStore();
	return useSyncExternalStore( stateStore.subscribe, () =>
		sessionIds.some( ( sessionId ) => {
			const state = stateStore.getState()[ sessionId ];
			return (
				!! state &&
				( state.phase !== 'idle' || !! state.queueSubmissionId || state.queuedPrompts.length > 0 )
			);
		} )
	);
}
