import type { SiteAgentEvent } from '@/data/core';
import type { LiveSiteMessage } from '@/data/live-sites';

// One turn of the site agent, from the user's message to its reply.

type TurnStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface TurnState {
	// Prefixes the ids of the messages the turn leaves, so a reply keeps its id from the stream
	// to the stored conversation and stays the same element on screen.
	id: string;
	status: TurnStatus;
	// The step the agent is taking now, shown as a status line while it runs.
	step: string | null;
	// What the agent said, in order: messages while it worked, then its reply.
	replies: string[];
	error: string | null;
}

export type TurnEvent = SiteAgentEvent | { type: 'cancelled' };

export function startTurn( id: string = crypto.randomUUID() ): TurnState {
	return { id, status: 'running', step: null, replies: [], error: null };
}

export function isTurnOver( state: TurnState ) {
	return state.status !== 'running';
}

export function reduceTurn( state: TurnState, event: TurnEvent ): TurnState {
	if ( isTurnOver( state ) ) return state;
	switch ( event.type ) {
		case 'progress':
			return { ...state, step: event.summary };
		case 'text':
			return { ...state, replies: [ ...state.replies, event.text ] };
		case 'completed': {
			// The final reply can repeat the last message sent while working.
			const replies =
				! event.text || state.replies.at( -1 ) === event.text
					? state.replies
					: [ ...state.replies, event.text ];
			return { ...state, status: 'completed', step: null, replies };
		}
		case 'failed':
			return { ...state, status: 'failed', step: null, error: event.message };
		case 'cancelled':
			return { ...state, status: 'cancelled', step: null };
	}
}

// The messages a finished turn leaves in the conversation.
export function getTurnMessages( state: TurnState ): LiveSiteMessage[] {
	const messages: LiveSiteMessage[] = state.replies.map( ( text, index ) => ( {
		id: `${ state.id }-${ index }`,
		role: 'agent',
		text,
	} ) );
	if ( state.error ) {
		messages.push( { id: `${ state.id }-error`, role: 'agent', text: state.error, failed: true } );
	}
	return messages;
}
