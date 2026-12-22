import { useEffect, useSyncExternalStore } from 'react';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { recommendedResponse } from '@studio/agent/protocol/sessions/question-answer';
import { USE_RECOMMENDATION } from '@studio/agent/protocol/tools';
import { useConnector, type SessionEntry } from '@/data/core';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useAgentRunStore } from './context';

// Use the persisted entry ID for the reply. The event only had a temporary ID.
function latestQuestionBatch( entries: SessionEntry[], id: string ) {
	const batch = [];
	for ( let i = entries.length - 1; i >= 0; i-- ) {
		const entry = entries[ i ];
		if ( isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) break;
		if ( ! isStudioCustomEntryOfType( entry, 'studio.agent_question' ) ) continue;
		const data = entry.data;
		if ( ! data || data.recommendationId !== id ) break;
		if ( ! data.endsTurn || data.confirmation || data.selectedLabel || ! data.options[ 0 ]?.label )
			return [];
		batch.unshift( { ...data, entryId: entry.id } );
	}
	return batch;
}

// Keep the timer alive when its chat unmounts. Only live question events start timers.
export function QuestionCountdowns() {
	const { stateStore } = useAgentRunStore();
	const ids = useSyncExternalStore( stateStore.subscribe, () =>
		Object.entries( stateStore.getState() )
			.filter( ( [ , state ] ) => state.questionCountdown )
			.map( ( [ id ] ) => id )
			.join( ' ' )
	);
	return ids
		? ids
				.split( ' ' )
				.map( ( sessionId ) => <Countdown key={ sessionId } sessionId={ sessionId } /> )
		: null;
}

function Countdown( { sessionId }: { sessionId: string } ) {
	const { stateStore, startRun, answerQuestions } = useAgentRunStore();
	const connector = useConnector();
	const { data: preferences } = useUserPreferences();
	const enabled = preferences?.autoSkipQuestions;
	const state = useSyncExternalStore(
		stateStore.subscribe,
		() => stateStore.getState()[ sessionId ]
	);
	const countdown = state?.questionCountdown;
	useEffect( () => {
		if ( ! countdown ) return;
		const cancel = () => stateStore.dispatch( sessionId, { type: 'countdown_cancel' } );
		if ( ! enabled ) {
			cancel();
			return;
		}
		if ( countdown.endsTurn && state.phase !== 'idle' ) return;
		let disposed = false;
		const current = () =>
			! disposed && stateStore.getState()[ sessionId ]?.questionCountdown === countdown;
		const expire = async () => {
			if ( ! current() ) return;
			try {
				// Another window can have answered or archived the chat during the countdown.
				const [ session, settings, runs ] = await Promise.all( [
					connector.getSession( sessionId ),
					connector.getUserPreferences(),
					connector.getActiveAgentRuns(),
				] );
				if ( ! current() || ! settings.autoSkipQuestions || session.summary.archived ) return;
				const active = runs.find( ( run ) => run.sessionId === sessionId );
				if ( ! countdown.endsTurn ) {
					const pending = active?.pendingQuestions;
					if (
						active?.runId === state.runId &&
						active?.phase === 'running' &&
						active.questionRequestId === state.questionRequestId &&
						pending?.length === 1 &&
						pending[ 0 ].recommendationId === countdown.id &&
						! pending[ 0 ].confirmation
					) {
						await answerQuestions( sessionId, { [ pending[ 0 ].question ]: USE_RECOMMENDATION } );
					}
					return;
				}
				if ( active ) return;
				const batch = latestQuestionBatch( session.entries, countdown.id );
				if ( ! batch.length ) return;
				const { text, recommendedAnswers } = recommendedResponse( batch );
				await startRun( sessionId, text, {
					reply: {
						sessionId,
						entryId: batch[ 0 ].entryId,
						excerpt: batch[ 0 ].question.slice( 0, 4000 ),
						recommendedAnswers,
					},
				} );
			} catch {
				// A failed read leaves the questions open. startRun reports delivery errors.
			} finally {
				if ( current() ) cancel();
			}
		};
		const timer = window.setTimeout(
			() => void expire(),
			Math.max( 0, countdown.deadline - Date.now() )
		);
		return () => {
			disposed = true;
			window.clearTimeout( timer );
		};
	}, [ answerQuestions, connector, countdown, enabled, sessionId, startRun, state, stateStore ] );
	return null;
}
