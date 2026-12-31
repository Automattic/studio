import { __ } from '@wordpress/i18n';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAgentRunStore } from './context';
import {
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
	// Answers accepted by the host while other questions are still open.
	pendingAnswers: Record< string, string >;
	// Follow-up prompts the user staged while a turn was in flight. FIFO:
	// the head auto-dispatches when the current run ends.
	queuedPrompts: QueuedPrompt[];
	sendingPrompt?: QueuedPrompt;
	sendingAnswers: boolean;
	questionRequestId?: string;
	queuePauseReason: QueuePauseReason | null;
	// The next message the last run suggested, for the composer to offer.
	suggestedPrompt?: string;
	dismissSuggestedPrompt: () => void;
	editingQueuedPromptId?: string;
	editQueuedPrompt: ( id: string ) => void;
	finishEditingQueuedPrompt: ( id: string ) => void;
	steeringAvailable: boolean;
	resumeQueue: () => void;
	updateQueuedPrompt: ( prompt: QueuedPrompt ) => void;
	reorderQueuedPrompts: ( ids: string[] ) => void;
	sendQueuedPrompt: ( prompt: QueuedPrompt ) => Promise< void >;
	sendMessage: ( prompt: string, options?: SendMessageOptions ) => Promise< void >;
	// Starts or queues a message in another chat, such as a thread of this one.
	sendToSession: (
		sessionId: string,
		prompt: string,
		options?: SendMessageOptions
	) => Promise< void >;
	interrupt: () => Promise< void >;
	// True when the host accepted this answer.
	answerQuestions: ( answers: Record< string, string > ) => Promise< boolean >;
	answerQuestion: ( question: string, answer: string ) => Promise< boolean >;
	removeQueuedPrompt: ( id: string ) => void;
}

type SiteAgentActivity = 'idle' | 'working' | 'pending-question';

function newId(): string {
	return crypto.randomUUID();
}

export function useAgentRun( sessionId: string | undefined ): LiveAgentEvents {
	const connector = useConnector();
	const {
		stateStore,
		dispatchSession,
		startRun,
		startQueuedPrompt,
		reconcileQueue,
		interrupt: interruptRun,
		answerQuestions: answerRunQuestions,
		syncActiveRuns,
	} = useAgentRunStore();
	// Per-session slices keep their identity while other sessions update, so
	// this only re-renders when this session's state actually changes.
	const state = useSyncExternalStore( stateStore.subscribe, () =>
		sessionId ? stateStore.getState()[ sessionId ] ?? initialAgentRunState : initialAgentRunState
	);
	const { phase, startedAt, isInterrupting, pendingQuestions, pendingAnswers, queuedPrompts } =
		state;

	const sendToSession = useCallback(
		async ( sessionId: string, prompt: string, options: SendMessageOptions = {} ) => {
			const live = stateStore.getState()[ sessionId ] ?? initialAgentRunState;
			// A message held behind a run is the first sign the run may be over without saying so.
			if ( live.runId && ! live.pendingQuestions.length ) void syncActiveRuns();
			if (
				options.delivery === 'steer' &&
				live.phase === 'running' &&
				live.runId &&
				! live.isInterrupting &&
				! live.sendingAnswers &&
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
				const { annotationDraft: _draft, ...payload } = options;
				void connector
					.steerAgentRun( live.runId, item.id, { ...payload, prompt } )
					.then( ( delivered ) => {
						// A transport acknowledgement can beat the ordered transcript event.
						if (
							! delivered &&
							stateStore.getState()[ sessionId ]?.queuedPrompts.includes( item )
						) {
							toast.info(
								__( 'The agent couldn’t take the correction. It will stay in the queue.' )
							);
							dispatchSession( sessionId, {
								type: 'queue_update',
								prompt: { ...item, pendingDelivery: false },
							} );
						}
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
				const previous = live.queuedPrompts.find( ( queued ) => queued.id === id );
				const item: QueuedPrompt = {
					...options,
					id,
					prompt,
				};
				dispatchSession( sessionId, {
					type: previous ? 'queue_update' : 'queue_append',
					prompt: item,
				} );
				return;
			}
			const id = options.turnId ?? newId();
			try {
				await startRun( sessionId, prompt, { ...options, turnId: id } );
			} catch {
				dispatchSession( sessionId, {
					type: 'queue_restore',
					prompt: { ...options, id, prompt },
					index: 0,
				} );
			}
		},
		[ connector, dispatchSession, stateStore, startRun, syncActiveRuns ]
	);
	const sendMessage = useCallback(
		async ( prompt: string, options?: SendMessageOptions ) => {
			if ( ! sessionId ) {
				throw new Error( 'No session selected' );
			}
			return sendToSession( sessionId, prompt, options );
		},
		[ sessionId, sendToSession ]
	);

	const interrupt = useCallback( async () => {
		if ( ! sessionId ) {
			return;
		}
		await interruptRun( sessionId );
	}, [ interruptRun, sessionId ] );

	const answerQuestions = useCallback(
		async ( answers: Record< string, string > ) => {
			if (
				! sessionId ||
				stateStore.getState()[ sessionId ]?.pendingQuestions !== pendingQuestions
			)
				return false;
			return answerRunQuestions( sessionId, answers );
		},
		[ answerRunQuestions, sessionId, stateStore, pendingQuestions ]
	);

	const answerQuestion = useCallback(
		( question: string, answer: string ) => answerQuestions( { [ question ]: answer } ),
		[ answerQuestions ]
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
		sendingPrompt: state.sendingPrompt,
		sendingAnswers: !! state.sendingAnswers,
		questionRequestId: state.questionRequestId,
		queuePauseReason: state.queuePauseReason,
		suggestedPrompt: state.suggestedPrompt,
		dismissSuggestedPrompt: () => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'prompt_suggestion_dismissed' } );
		},
		editingQueuedPromptId: state.editingQueuedPromptId,
		editQueuedPrompt: ( id ) => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_edit_start', id } );
		},
		finishEditingQueuedPrompt: ( id ) => {
			if ( sessionId ) dispatchSession( sessionId, { type: 'queue_edit_end', id } );
		},
		steeringAvailable:
			phase === 'running' &&
			!! state.runId &&
			! isInterrupting &&
			! state.sendingAnswers &&
			! pendingQuestions.length,
		resumeQueue: () => {
			if ( ! sessionId ) return;
			if ( stateStore.getState()[ sessionId ]?.phase !== 'idle' ) {
				dispatchSession( sessionId, { type: 'queue_resume' } );
				return;
			}
			void reconcileQueue( sessionId )
				.then( ( reconciled ) => {
					if ( reconciled ) dispatchSession( sessionId, { type: 'queue_resume' } );
				} )
				.catch( ( error ) =>
					toast.error( __( 'Couldn’t resume the message queue' ), {
						description: getErrorMessage( error ),
					} )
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
				if ( await reconcileQueue( sessionId ) ) {
					const { queuedPrompts: remaining } =
						stateStore.getState()[ sessionId ] ?? initialAgentRunState;
					const current = remaining.find( ( q ) => q.id === item.id );
					if ( current ) await startQueuedPrompt( sessionId, current );
				}
			} else {
				await sendMessage( item.prompt, { ...item, turnId: item.id, delivery: 'steer' } );
			}
		},
		sendMessage,
		sendToSession,
		interrupt,
		answerQuestion,
		answerQuestions,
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
