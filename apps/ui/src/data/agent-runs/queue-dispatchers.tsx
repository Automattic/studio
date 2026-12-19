import { getEffectiveSessionProvider } from '@studio/agent/protocol/sessions/model';
import { useEffect, useSyncExternalStore } from 'react';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useChatAvailability } from '@/data/queries/use-chat-availability';
import { useIsOutOfAiCredits } from '@/data/queries/use-is-out-of-ai-credits';
import { useSession } from '@/data/queries/use-sessions';
import { useAgentRunStore } from './context';
import { initialAgentRunState } from './store';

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
	const { stateStore, dispatchSession, startQueuedPrompt, reconcileQueue } = useAgentRunStore();
	const state = useSyncExternalStore(
		stateStore.subscribe,
		() => stateStore.getState()[ sessionId ] ?? initialAgentRunState
	);
	const { data: session, isFetching: isTranscriptFetching } = useSession( sessionId );
	const { data: aiSettings } = useAiSettings();
	const provider = getEffectiveSessionProvider( session?.entries ?? [], aiSettings );
	const { reason } = useChatAvailability( provider );
	const isOutOfCredits = useIsOutOfAiCredits();
	// Holding rather than clearing: a balance spent mid-run leaves the queued
	// prompt visible and it dispatches on its own once a top-up refreshes the
	// quota, instead of being silently dropped or sent to a certain rejection.
	const held =
		! session ||
		// Starting a follow-up would cancel the previous turn's transcript refresh.
		isTranscriptFetching ||
		!! reason ||
		( isOutOfCredits && provider === 'wpcom' );
	const pendingIds = state.queuedPrompts
		.filter( ( item ) => item.pendingDelivery )
		.map( ( item ) => item.id )
		.join( ' ' );
	useEffect( () => {
		if ( state.phase !== 'idle' || ! pendingIds ) return;
		let cancelled = false;
		void reconcileQueue( sessionId ).catch( () => {
			if ( cancelled || stateStore.getState()[ sessionId ]?.phase !== 'idle' ) return;
			dispatchSession( sessionId, { type: 'queue_pause', reason: 'error' } );
		} );
		return () => {
			cancelled = true;
		};
	}, [ dispatchSession, pendingIds, reconcileQueue, sessionId, state.phase, stateStore ] );
	const next =
		state.phase === 'idle' &&
		! state.queueSubmissionId &&
		! pendingIds &&
		! state.queuePauseReason &&
		state.queuedPrompts[ 0 ]?.id !== state.editingQueuedPromptId &&
		! held
			? state.queuedPrompts[ 0 ]
			: undefined;

	useEffect( () => {
		if ( next && stateStore.getState()[ sessionId ] === state ) {
			void startQueuedPrompt( sessionId, next );
		}
	}, [ next, startQueuedPrompt, sessionId, state, stateStore ] );

	return null;
}
