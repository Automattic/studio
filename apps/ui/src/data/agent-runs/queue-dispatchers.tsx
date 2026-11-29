import { getEffectiveSessionProvider } from '@studio/agent/protocol/sessions/model';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { useConnector } from '@/data/core';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useIsOutOfAiCredits } from '@/data/queries/use-is-out-of-ai-credits';
import { SESSIONS_QUERY_KEY, useSession } from '@/data/queries/use-sessions';
import { useAgentRunStore } from './context';
import { getSubmittedInputIds, initialAgentRunState } from './store';

// One dispatcher per session with queued prompts, so a queue keeps draining
// after its chat is closed.
export function QueueDispatchers() {
	const store = useAgentRunStore();
	const ids = useSyncExternalStore( store.stateStore.subscribe, () =>
		Object.entries( store.stateStore.getState() )
			.filter( ( [ , state ] ) => state.queuedPrompts.length > 0 )
			.map( ( [ sessionId ] ) => sessionId )
			.join( ' ' )
	);
	return ids
		? ids
				.split( ' ' )
				.map( ( sessionId ) => <QueueDispatcher key={ sessionId } sessionId={ sessionId } /> )
		: null;
}

function QueueDispatcher( { sessionId }: { sessionId: string } ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const { stateStore, dispatchSession, startRun } = useAgentRunStore();
	const state = useSyncExternalStore(
		stateStore.subscribe,
		() => stateStore.getState()[ sessionId ] ?? initialAgentRunState
	);
	const { data: session } = useSession( sessionId );
	const { data: aiSettings, isPending: isAiSettingsPending } = useAiSettings();
	const isOutOfCredits = useIsOutOfAiCredits();
	// Holding rather than clearing: a balance spent mid-run leaves the queued
	// prompt visible and it dispatches on its own once a top-up refreshes the
	// quota, instead of being silently dropped or sent to a certain rejection.
	const held =
		! session ||
		isAiSettingsPending ||
		( isOutOfCredits && getEffectiveSessionProvider( session.entries, aiSettings ) === 'wpcom' );
	const pendingIds = state.queuedPrompts
		.filter( ( item ) => item.pendingDelivery )
		.map( ( item ) => item.id )
		.join( ' ' );
	useEffect( () => {
		if ( state.phase !== 'idle' || ! pendingIds ) return;
		let cancelled = false;
		void connector
			.getSession( sessionId )
			.then( ( fresh ) => {
				const live = stateStore.getState()[ sessionId ];
				if ( cancelled || live?.phase !== 'idle' ) return;
				const submitted = getSubmittedInputIds( fresh.entries );
				queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, sessionId ], fresh );
				for ( const item of live.queuedPrompts.filter( ( item ) => item.pendingDelivery ) )
					dispatchSession(
						sessionId,
						submitted.has( item.id )
							? { type: 'queue_remove', id: item.id }
							: { type: 'queue_update', prompt: { ...item, pendingDelivery: false } }
					);
			} )
			.catch( () => {
				if ( cancelled || stateStore.getState()[ sessionId ]?.phase !== 'idle' ) return;
				dispatchSession( sessionId, { type: 'queue_pause', reason: 'error' } );
			} );
		return () => {
			cancelled = true;
		};
	}, [ connector, dispatchSession, pendingIds, queryClient, sessionId, state.phase, stateStore ] );
	const next =
		state.phase === 'idle' &&
		! state.queueSubmissionId &&
		! pendingIds &&
		! state.queuePauseReason &&
		! state.queuedPrompts[ 0 ]?.pendingDelivery &&
		state.queuedPrompts[ 0 ]?.id !== state.editingQueuedPromptId &&
		! held
			? state.queuedPrompts[ 0 ]
			: undefined;

	useEffect( () => {
		const live = stateStore.getState()[ sessionId ];
		if (
			! next ||
			live?.phase !== 'idle' ||
			live.queueSubmissionId ||
			live.queuePauseReason ||
			live.queuedPrompts[ 0 ] !== next ||
			live.editingQueuedPromptId === next.id
		) {
			return;
		}
		dispatchSession( sessionId, { type: 'queue_shift' } );
		const { id: _id, prompt, ...options } = next;
		// Retain the failed item at the head and wait for an explicit resume.
		void startRun( sessionId, prompt, { ...options, turnId: next.id } ).then(
			() => dispatchSession( sessionId, { type: 'queue_submission_ended', id: next.id } ),
			() => dispatchSession( sessionId, { type: 'queue_restore', prompt: next } )
		);
	}, [ dispatchSession, next, sessionId, startRun, stateStore ] );

	return null;
}
