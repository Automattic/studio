import { toast } from '@/data/app-messages';
import { __ } from '@wordpress/i18n';
import { initialAgentRunState, type QueuedPrompt, type SessionStateStore } from './store';
import type { Connector } from '@/data/core';

/**
 * Saves each chat's queue as it changes and restores saved queues paused, so closing the app or
 * the page doesn't lose them. Resuming drops what the transcript shows was already sent.
 */
export function persistChatQueues( store: SessionStateStore, connector: Connector ): () => void {
	const { getChatQueues, saveChatQueue } = connector;
	if ( ! getChatQueues || ! saveChatQueue ) return () => undefined;
	let saved: ReturnType< SessionStateStore[ 'getState' ] > = {};
	const writes = new Map< string, Promise< void > >();

	const unsubscribe = store.subscribe( () => {
		const states = store.getState();
		for ( const [ sessionId, state ] of Object.entries( states ) ) {
			const last = saved[ sessionId ] ?? initialAgentRunState;
			if (
				state.queuedPrompts === last.queuedPrompts &&
				state.queuePauseReason === last.queuePauseReason &&
				state.sendingPrompt === last.sendingPrompt
			)
				continue;
			const queue = {
				pauseReason: state.queuePauseReason ?? undefined,
				messages: state.sendingPrompt
					? [ state.sendingPrompt, ...state.queuedPrompts ]
					: state.queuedPrompts,
			};
			// Chained, so a chat's writes land in order.
			writes.set(
				sessionId,
				( writes.get( sessionId ) ?? Promise.resolve() )
					.then( () => saveChatQueue( sessionId, queue ) )
					.catch( () => {
						toast.error(
							__( 'Couldn’t save the queue. Changes may be lost when you close the app.' ),
							{ id: 'queue-save-' + sessionId }
						);
					} )
			);
		}
		saved = states;
	} );
	void getChatQueues()
		.catch( () => [] )
		.then( ( queues ) => {
			for ( const { sessionId, pauseReason, messages } of queues )
				store.dispatch( sessionId, {
					type: 'queue_hydrate',
					prompts: messages as QueuedPrompt[],
					pauseReason: pauseReason ?? 'stopped',
				} );
		} );
	return unsubscribe;
}
