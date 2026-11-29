import { stripMediaWidgetPayloadLines } from '@studio/agent/protocol/chat-artifacts';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { getMessagePreview } from '../reply-reference';
import { resolveBatchedAnswerForQuestion } from './question-answer';
import type { AiSessionSummary } from './types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface MessageSearchResult {
	sessionId: string;
	snippet: string;
}

export const MESSAGE_SEARCH_RESULT_LIMIT = 20;
const SNIPPET_LENGTH = 120;
const SNIPPET_CONTEXT = 20;

function searchableText( entries: SessionEntry[], index: number ): string {
	const entry = entries[ index ];
	if (
		isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
		entry.data?.source === 'prompt'
	) {
		const { text, visualAnnotations, attachments } = entry.data;
		return [
			...( visualAnnotations?.length
				? visualAnnotations.map( ( note ) => note.comment )
				: [ text ] ),
			...( attachments?.map( ( file ) => file.name ) ?? [] ),
		]
			.filter( Boolean )
			.join( '\n' );
	}
	if ( entry.type === 'message' && entry.message?.role === 'assistant' ) {
		return getMessagePreview(
			stripMediaWidgetPayloadLines(
				( entry.message.content ?? [] )
					.flatMap( ( block ) =>
						block.type === 'text' && typeof block.text === 'string' ? [ block.text ] : []
					)
					.join( '\n' )
			)
		);
	}
	if ( isStudioCustomEntryOfType( entry, 'studio.agent_question' ) && entry.data ) {
		const answer = entry.data.selectedLabel ?? resolveBatchedAnswerForQuestion( entries, index );
		return answer && answer !== SKIPPED_QUESTION && answer !== STOPPED_WITHOUT_ANSWER
			? `${ entry.data.question } ${ answer }`
			: entry.data.question;
	}
	return '';
}

export function getMessageSearchQuery( value: unknown ): string {
	return typeof value === 'string' ? value.trim().slice( 0, 200 ).trimEnd().toLowerCase() : '';
}

export function prepareSearchableMessages( entries: SessionEntry[] ): string[] {
	const messages: string[] = [];
	for ( let index = entries.length - 1; index >= 0; index-- ) {
		const text = searchableText( entries, index ).replace( /\s+/g, ' ' ).trim();
		if ( text ) messages.push( text );
	}
	return messages;
}

export async function searchPreparedMessagesInSessions< T extends Pick< AiSessionSummary, 'id' > >(
	query: string,
	sessions: readonly T[],
	loadMessages: ( session: T ) => Promise< string[] >,
	signal?: AbortSignal
): Promise< MessageSearchResult[] > {
	const normalizedQuery = getMessageSearchQuery( query );
	if ( normalizedQuery.length < 2 ) return [];
	const words = normalizedQuery.split( /\s+/ );
	const results: MessageSearchResult[] = [];
	let lastYield = performance.now();
	let examined = 0;
	for ( const session of sessions ) {
		signal?.throwIfAborted();
		const messages = await loadMessages( session );
		signal?.throwIfAborted();
		for ( const text of messages ) {
			if ( ++examined % 128 === 0 && performance.now() - lastYield > 8 ) {
				await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
				signal?.throwIfAborted();
				lastYield = performance.now();
			}
			const normalized = text.toLowerCase();
			if ( ! words.every( ( word ) => normalized.includes( word ) ) ) continue;
			const matchAt = normalized.indexOf( words[ 0 ] );
			let start = matchAt > SNIPPET_CONTEXT * 2 ? matchAt - SNIPPET_CONTEXT : 0;
			if ( start && ! /\s/.test( text[ start - 1 ] ) ) {
				const nextSpace = text.indexOf( ' ', start );
				start = nextSpace >= 0 && nextSpace < matchAt ? nextSpace + 1 : matchAt;
			}
			const end = start + SNIPPET_LENGTH;
			results.push( {
				sessionId: session.id,
				snippet: `${ start ? '…' : '' }${ text.slice( start, end ).trim() }${
					text.length > end ? '…' : ''
				}`,
			} );
			if ( results.length > MESSAGE_SEARCH_RESULT_LIMIT ) return results;
			break;
		}
	}
	return results;
}

export async function searchMessagesInSessions< T extends Pick< AiSessionSummary, 'id' > >(
	query: string,
	sessions: readonly T[],
	loadEntries: ( session: T ) => Promise< SessionEntry[] >,
	signal?: AbortSignal
): Promise< MessageSearchResult[] > {
	return searchPreparedMessagesInSessions(
		query,
		sessions,
		async ( session ) => prepareSearchableMessages( await loadEntries( session ) ),
		signal
	);
}
