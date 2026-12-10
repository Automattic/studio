import { initialAgentRunState, type QueuedPrompt, type SessionStateStore } from './store';
import type { Connector } from '@/data/core';

/**
 * Keeps each chat's queued messages on the backend, so closing the app or the page doesn't lose
 * them. A saved queue comes back paused, so nothing is sent until the user resumes it, which drops
 * what the transcript shows was already sent. Returns a function that stops saving.
 */
export function persistChatQueues( store: SessionStateStore, connector: Connector ): () => void {
	const { getChatQueues, saveChatQueue } = connector;
	if ( ! getChatQueues || ! saveChatQueue ) return () => undefined;
	let stopped = false;
	let ready = false;
	const saved = new Map<
		string,
		Pick< typeof initialAgentRunState, 'queuedPrompts' | 'queuePauseReason' >
	>();
	const writing = new Set< string >();
	const dirty = new Set< string >();

	// One write per chat at a time, each with the latest queue, so a slow write can't land last.
	const save = ( sessionId: string ) => {
		dirty.add( sessionId );
		if ( writing.has( sessionId ) ) return;
		dirty.delete( sessionId );
		writing.add( sessionId );
		const { queuedPrompts, queuePauseReason } =
			store.getState()[ sessionId ] ?? initialAgentRunState;
		void saveChatQueue( sessionId, {
			pauseReason: queuePauseReason ?? undefined,
			messages: queuedPrompts,
		} )
			.catch( () => undefined )
			.finally( () => {
				writing.delete( sessionId );
				if ( dirty.has( sessionId ) && ! stopped ) save( sessionId );
			} );
	};

	const saveChanges = () => {
		if ( ! ready ) return;
		for ( const [ sessionId, state ] of Object.entries( store.getState() ) ) {
			const last = saved.get( sessionId ) ?? initialAgentRunState;
			if (
				state.queuedPrompts === last.queuedPrompts &&
				state.queuePauseReason === last.queuePauseReason
			)
				continue;
			saved.set( sessionId, state );
			save( sessionId );
		}
	};

	const unsubscribe = store.subscribe( saveChanges );
	void getChatQueues()
		.catch( () => [] )
		.then( ( queues ) => {
			if ( stopped ) return;
			for ( const { sessionId, pauseReason, messages } of queues ) {
				const before = store.getState()[ sessionId ];
				store.dispatch( sessionId, {
					type: 'queue_hydrate',
					prompts: messages as QueuedPrompt[],
					pauseReason: pauseReason ?? 'stopped',
				} );
				const after = store.getState()[ sessionId ];
				// Nothing to write back unless the chat queued more before its saved queue arrived.
				if ( after && ! before?.queuedPrompts.length ) saved.set( sessionId, after );
			}
			ready = true;
			saveChanges();
		} );
	return () => {
		stopped = true;
		unsubscribe();
	};
}
