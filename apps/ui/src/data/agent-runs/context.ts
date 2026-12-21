import { createContext, useContext } from 'react';
import type { AgentRunAction, QueuedPrompt, SendMessageOptions, SessionStateStore } from './store';

export interface AgentRunStore {
	stateStore: SessionStateStore;
	dispatchSession: ( sessionId: string, action: AgentRunAction ) => void;
	reconcileQueue: ( sessionId: string ) => Promise< boolean >;
	startRun: ( sessionId: string, prompt: string, options?: SendMessageOptions ) => Promise< void >;
	startQueuedPrompt: ( sessionId: string, item: QueuedPrompt ) => Promise< void >;
	interrupt: ( sessionId: string ) => Promise< void >;
	answerQuestions: ( sessionId: string, answers: Record< string, string > ) => Promise< boolean >;
	// Ends any run the agent no longer has: one whose end was never reported.
	syncActiveRuns: () => Promise< void >;
}

export const AgentRunContext = createContext< AgentRunStore | null >( null );

export function useAgentRunStore(): AgentRunStore {
	const store = useContext( AgentRunContext );
	if ( ! store ) {
		throw new Error( 'Agent run hooks must be used within AgentRunProvider' );
	}
	return store;
}
