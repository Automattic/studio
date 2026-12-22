import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';
import type {
	SessionEntry,
	StudioChatFileAttachment,
	StudioChatImage,
	StudioVisualAnnotationSummary,
} from '@/data/core';

export const OPTIMISTIC_QUESTION_ID_PREFIX = 'optimistic-question:';

export type PendingQuestion = NonNullable< ActiveAgentRun[ 'pendingQuestions' ] >[ number ];

export interface SendMessageOptions {
	turnId?: string;
	delivery?: 'steer' | 'queue';
	annotationDraft?: {
		text: string;
		notes: import('@studio/agent/protocol/visual-annotations').VisualAnnotation[];
	};
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
	displayMessage?: string;
	images?: StudioChatImage[];
	files?: StudioChatFileAttachment[];
	visualAnnotations?: StudioVisualAnnotationSummary[];
}

export interface QueuedPrompt extends SendMessageOptions {
	pendingDelivery?: boolean;
	id: string;
	prompt: string;
}

// `starting` means the prompt was submitted and the subprocess run id is being created.
// `running` means the agent loop is working (thinking indicator shown).
// `winding_down` means the turn completed, but the subprocess is still draining.
// `idle` means no active run.
type RunPhase = 'idle' | 'starting' | 'running' | 'winding_down';
export type QueuePauseReason = 'user' | 'stopped' | 'error';

export interface QuestionCountdown {
	id: string;
	deadline: number;
	endsTurn: boolean;
}

export interface AgentRunState {
	startedHere?: boolean;
	questionCountdown?: QuestionCountdown;
	phase: RunPhase;
	runId: string | null;
	startedAt: number | null;
	pendingFirstMessage?: boolean;
	sendingAnswers?: boolean;
	questionRequestId?: string;
	isInterrupting: boolean;
	pendingQuestions: PendingQuestion[];
	pendingAnswers: Record< string, string >;
	queuedPrompts: QueuedPrompt[];
	editingQueuedPromptId?: string;
	// A failed start can reset the phase before its promise settles.
	queueSubmissionId?: string;
	sendingPrompt?: QueuedPrompt;
	queuePauseReason: QueuePauseReason | null;
}

export const initialAgentRunState: AgentRunState = {
	phase: 'idle',
	runId: null,
	startedAt: null,
	isInterrupting: false,
	pendingQuestions: [],
	pendingAnswers: {},
	queuedPrompts: [],
	queuePauseReason: null,
};

export type AgentRunAction =
	| {
			type: 'hydrate_active_run';
			runId: string;
			startedAt: number;
			interrupting: boolean;
			pendingQuestions?: PendingQuestion[];
			pendingAnswers?: Record< string, string >;
			questionRequestId?: string;
	  }
	| { type: 'send_pending'; startedAt: number; pendingFirstMessage?: boolean }
	| { type: 'send_start'; runId: string; startedAt: number }
	| { type: 'turn_completed' }
	| { type: 'run_ended'; success?: boolean }
	| { type: 'countdown_start'; countdown: QuestionCountdown }
	| { type: 'countdown_cancel' }
	| { type: 'interrupt_requested' }
	| { type: 'questions_added'; questions: PendingQuestion[]; questionRequestId?: string }
	| { type: 'question_answered'; question: string; answer: string }
	| { type: 'batch_sending' }
	| { type: 'batch_dispatched' }
	| {
			type: 'batch_dispatch_failed';
			questions: PendingQuestion[];
			answers: Record< string, string >;
	  }
	| { type: 'queue_append'; prompt: QueuedPrompt }
	| { type: 'queue_remove'; id: string }
	| { type: 'queue_submit'; id: string }
	| { type: 'queue_submission_ended'; id: string }
	| { type: 'queue_pause'; reason?: QueuePauseReason }
	| { type: 'queue_resume' }
	| { type: 'queue_update'; prompt: QueuedPrompt }
	| { type: 'queue_edit_start'; id: string }
	| { type: 'queue_edit_end'; id: string }
	| { type: 'queue_restore'; prompt: QueuedPrompt; index: number }
	| { type: 'queue_hydrate'; prompts: QueuedPrompt[]; pauseReason: QueuePauseReason }
	| { type: 'queue_reorder'; ids: string[] };

function resolveRunStartedAt( state: AgentRunState, runId: string, startedAt: number ): number {
	if ( state.phase === 'starting' || state.runId === runId ) {
		return state.startedAt ?? startedAt;
	}
	return startedAt;
}

function agentRunReducer( state: AgentRunState, action: AgentRunAction ): AgentRunState {
	switch ( action.type ) {
		case 'countdown_start':
			return { ...state, questionCountdown: action.countdown };
		case 'countdown_cancel':
			return state.questionCountdown ? { ...state, questionCountdown: undefined } : state;
		case 'hydrate_active_run': {
			const sameRun = state.runId === action.runId;
			const sameRequest =
				sameRun &&
				! action.interrupting &&
				( action.pendingQuestions === undefined ||
					state.questionRequestId === action.questionRequestId );
			const sendingAnswers = sameRequest && state.sendingAnswers;
			const pendingQuestions = action.interrupting
				? []
				: sameRequest && ( sendingAnswers || state.questionRequestId || ! action.pendingQuestions )
				? state.pendingQuestions
				: action.pendingQuestions ?? [];
			return {
				...state,
				startedHere: state.phase === 'starting' || ( sameRun && state.startedHere ),
				questionCountdown: sameRequest ? state.questionCountdown : undefined,
				phase:
					action.interrupting || ( state.runId === action.runId && state.phase === 'winding_down' )
						? 'winding_down'
						: 'running',
				runId: action.runId,
				startedAt: resolveRunStartedAt( state, action.runId, action.startedAt ),
				isInterrupting: action.interrupting,
				pendingQuestions,
				sendingAnswers,
				questionRequestId: pendingQuestions.length
					? action.questionRequestId ?? state.questionRequestId
					: undefined,
				pendingAnswers: ! pendingQuestions.length
					? {}
					: sameRequest && ( sendingAnswers || ! action.pendingAnswers )
					? state.pendingAnswers
					: action.pendingAnswers ?? {},
			};
		}
		case 'send_pending':
			return {
				...state,
				questionCountdown: undefined,
				phase: 'starting',
				startedHere: true,
				runId: null,
				startedAt: action.startedAt,
				pendingFirstMessage: action.pendingFirstMessage,
				isInterrupting: false,
			};
		case 'send_start':
			return {
				...state,
				phase: 'running',
				runId: action.runId,
				startedAt: resolveRunStartedAt( state, action.runId, action.startedAt ),
				isInterrupting: false,
			};
		case 'turn_completed':
			return {
				...state,
				phase: state.phase === 'idle' ? 'idle' : 'winding_down',
				pendingQuestions: [],
				questionRequestId: undefined,
				sendingAnswers: false,
				pendingAnswers: {},
			};
		case 'run_ended':
			// Queue state survives run boundaries, including an edit in progress.
			return {
				...initialAgentRunState,
				questionCountdown:
					action.success && state.questionCountdown?.endsTurn ? state.questionCountdown : undefined,
				queuedPrompts: state.queuedPrompts,
				queuePauseReason: state.queuedPrompts.length ? state.queuePauseReason : null,
				editingQueuedPromptId: state.editingQueuedPromptId,
				queueSubmissionId: state.queueSubmissionId,
				sendingPrompt: state.sendingPrompt,
			};
		case 'interrupt_requested':
			return {
				...state,
				questionCountdown: undefined,
				phase: 'winding_down',
				isInterrupting: true,
				queuePauseReason: state.queuedPrompts.length
					? state.queuePauseReason === 'user'
						? 'user'
						: 'stopped'
					: null,
				pendingQuestions: [],
				questionRequestId: undefined,
				sendingAnswers: false,
				pendingAnswers: {},
			};
		case 'questions_added':
			if ( action.questionRequestId && action.questionRequestId === state.questionRequestId )
				return state;
			return {
				...state,
				questionRequestId: action.questionRequestId,
				sendingAnswers: false,
				pendingQuestions: state.sendingAnswers
					? action.questions
					: [ ...state.pendingQuestions, ...action.questions ],
				pendingAnswers: state.sendingAnswers ? {} : state.pendingAnswers,
			};
		case 'question_answered':
			return {
				...state,
				sendingAnswers: false,
				pendingAnswers: { ...state.pendingAnswers, [ action.question ]: action.answer },
			};
		case 'batch_sending':
			return { ...state, questionCountdown: undefined, sendingAnswers: true };
		case 'batch_dispatched':
			return {
				...state,
				questionRequestId: undefined,
				sendingAnswers: false,
				pendingQuestions: [],
				pendingAnswers: {},
			};
		case 'batch_dispatch_failed':
			return {
				...state,
				sendingAnswers: false,
				pendingQuestions: action.questions,
				pendingAnswers: action.answers,
			};
		case 'queue_append':
			return {
				...state,
				questionCountdown: undefined,
				queuePauseReason: state.queuePauseReason ?? ( state.isInterrupting ? 'stopped' : null ),
				queuedPrompts: [ ...state.queuedPrompts, action.prompt ],
			};
		case 'queue_remove': {
			const queuedPrompts = state.queuedPrompts.filter( ( q ) => q.id !== action.id );
			return {
				...state,
				queuedPrompts,
				queuePauseReason: queuedPrompts.length ? state.queuePauseReason : null,
				editingQueuedPromptId:
					state.editingQueuedPromptId === action.id ? undefined : state.editingQueuedPromptId,
			};
		}
		case 'queue_pause':
			return state.queuedPrompts.length
				? {
						...state,
						queuePauseReason: state.queuePauseReason === 'user' ? 'user' : action.reason ?? 'user',
				  }
				: state;
		case 'queue_resume':
			return { ...state, queuePauseReason: null };
		case 'queue_edit_start':
			return state.queuedPrompts.some( ( item ) => item.id === action.id && ! item.pendingDelivery )
				? { ...state, editingQueuedPromptId: action.id }
				: state;
		case 'queue_edit_end':
			return state.editingQueuedPromptId === action.id
				? { ...state, editingQueuedPromptId: undefined }
				: state;
		case 'queue_update':
			return {
				...state,
				queuedPrompts: state.queuedPrompts.map( ( item ) =>
					item.id === action.prompt.id ? action.prompt : item
				),
			};
		case 'queue_restore': {
			const queuedPrompts = [ ...state.queuedPrompts ];
			queuedPrompts.splice( action.index, 0, action.prompt );
			return {
				...state,
				queueSubmissionId:
					state.queueSubmissionId === action.prompt.id ? undefined : state.queueSubmissionId,
				sendingPrompt:
					state.sendingPrompt?.id === action.prompt.id ? undefined : state.sendingPrompt,
				queuedPrompts,
				queuePauseReason: state.queuePauseReason === 'user' ? 'user' : 'error',
			};
		}
		case 'queue_hydrate':
			return state.queuedPrompts.length
				? state
				: { ...state, queuedPrompts: action.prompts, queuePauseReason: action.pauseReason };
		case 'queue_reorder': {
			const positions = new Map( action.ids.map( ( id, index ) => [ id, index ] ) );
			return {
				...state,
				queuedPrompts: [ ...state.queuedPrompts ].sort(
					( a, b ) =>
						( positions.get( a.id ) ?? positions.size ) -
						( positions.get( b.id ) ?? positions.size )
				),
			};
		}
		case 'queue_submit':
			return {
				...state,
				queueSubmissionId: action.id,
				sendingPrompt: state.queuedPrompts.find( ( item ) => item.id === action.id ),
				queuedPrompts: state.queuedPrompts.filter( ( item ) => item.id !== action.id ),
				queuePauseReason: state.queuedPrompts.length > 1 ? state.queuePauseReason : null,
			};
		case 'queue_submission_ended':
			return state.queueSubmissionId === action.id
				? { ...state, queueSubmissionId: undefined, sendingPrompt: undefined }
				: state;
	}
}

export function hasUnansweredQuestion( state: AgentRunState ): boolean {
	return state.pendingQuestions.some(
		( pendingQuestion ) => typeof state.pendingAnswers[ pendingQuestion.question ] !== 'string'
	);
}

type StatesBySession = Record< string, AgentRunState >;

// External store instead of useReducer state so per-session hooks can
// subscribe with `useSyncExternalStore` and re-render only when their own
// session's slice changes — a streaming tick for one session must not
// re-render every sidebar row.
export interface SessionStateStore {
	getState: () => StatesBySession;
	dispatch: ( sessionId: string, action: AgentRunAction ) => void;
	subscribe: ( listener: () => void ) => () => void;
}

export function createSessionStateStore(): SessionStateStore {
	let state: StatesBySession = {};
	const listeners = new Set< () => void >();
	return {
		getState: () => state,
		dispatch: ( sessionId, action ) => {
			const previous = state[ sessionId ] ?? initialAgentRunState;
			const next = agentRunReducer( previous, action );
			if ( next === previous ) {
				return;
			}
			state = { ...state, [ sessionId ]: next };
			listeners.forEach( ( listener ) => listener() );
		},
		subscribe: ( listener ) => {
			listeners.add( listener );
			return () => {
				listeners.delete( listener );
			};
		},
	};
}

export function getSubmittedInputIds( entries: SessionEntry[] ): Set< string > {
	return new Set(
		entries.flatMap( ( entry ) =>
			isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) && entry.data?.inputId
				? [ entry.data.inputId ]
				: []
		)
	);
}
