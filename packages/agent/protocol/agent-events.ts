import type { JsonEvent } from '@studio/agent/protocol/json-events';

export type AgentEvent =
	| JsonEvent
	| { type: 'run.started'; timestamp: string }
	| { type: 'run.interrupting'; timestamp: string }
	| { type: 'run.exited'; timestamp: string; status: 'success' | 'error'; code: number | null }
	| { type: 'run.interrupted'; timestamp: string };

export interface AgentRunEvent {
	runId: string;
	sessionId: string;
	event: AgentEvent;
}

export interface ActiveAgentRun {
	runId: string;
	sessionId: string;
	startedAt: number;
	phase: 'running' | 'interrupting';
	questionRequestId?: string;
	pendingAnswers?: Record< string, string >;
	pendingQuestions?: Extract< JsonEvent, { type: 'question.asked' } >[ 'questions' ];
}

// A host can accept one answer at a time, but ask_user resolves only when every
// question has an answer (including skips). A revised answer replaces the old one.
export function collectQuestionAnswers(
	run: {
		pendingQuestions: readonly { question: string }[];
		pendingAnswers?: Record< string, string >;
	},
	updates: Record< string, string >
) {
	const answers = { ...run.pendingAnswers, ...updates };
	for ( const [ question, answer ] of Object.entries( updates ) ) {
		if (
			typeof answer !== 'string' ||
			! run.pendingQuestions.some( ( q ) => q.question === question )
		) {
			throw new Error( 'This question is no longer pending.' );
		}
	}
	if ( run.pendingQuestions.every( ( q ) => typeof answers[ q.question ] === 'string' ) )
		return answers;
	run.pendingAnswers = answers;
}
