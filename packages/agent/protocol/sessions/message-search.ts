import { stripMediaWidgetPayloadLines } from '@studio/agent/protocol/chat-artifacts';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { resolveBatchedAnswerForQuestion } from './question-answer';
import type { AiSessionSummary } from './types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface MessageSearchResult {
	sessionId: string;
	entryId: string;
	snippet: string;
}

const MAX_RESULTS = 20;
const SNIPPET_LENGTH = 180;

export function plainChatMessageText( text: string ): string {
	return text
		.replace( /```[^\n]*\n([\s\S]*?)```/g, '$1' )
		.replace( /!?\[([^\]]*)\]\([^)]*\)/g, '$1' )
		.replace( /^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, '' )
		.replace( /(?:`{1,2}|\*\*|__|~~)/g, '' )
		.replace( /(^|\s)\*([^*\n]+)\*(?=\s|[.,!?]|$)/g, '$1$2' )
		.replace( /\s+/g, ' ' )
		.trim();
}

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
		return stripMediaWidgetPayloadLines(
			( entry.message.content ?? [] )
				.flatMap( ( block ) =>
					block.type === 'text' && typeof block.text === 'string' ? [ block.text ] : []
				)
				.join( '\n' )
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

export async function searchMessagesInSessions<
	T extends Pick< AiSessionSummary, 'id' | 'archived' >,
>(
	query: string,
	sessions: readonly T[],
	loadEntries: ( session: T ) => Promise< SessionEntry[] >
): Promise< MessageSearchResult[] > {
	const normalizedQuery = getMessageSearchQuery( query );
	if ( normalizedQuery.length < 2 ) return [];
	const words = normalizedQuery.split( /\s+/ );
	const results: MessageSearchResult[] = [];
	for ( const session of sessions ) {
		if ( session.archived ) continue;
		const entries = await loadEntries( session );
		for ( let index = entries.length - 1; index >= 0; index-- ) {
			const entry = entries[ index ];
			if ( ! entry?.id ) continue;
			const text = plainChatMessageText( searchableText( entries, index ) );
			const normalized = text.toLowerCase();
			if ( ! words.every( ( word ) => normalized.includes( word ) ) ) continue;
			const start = Math.max( 0, normalized.indexOf( words[ 0 ] ) - 60 );
			const end = start + SNIPPET_LENGTH;
			results.push( {
				sessionId: session.id,
				entryId: entry.id,
				snippet: `${ start ? '…' : '' }${ text.slice( start, end ).trim() }${
					text.length > end ? '…' : ''
				}`,
			} );
			if ( results.length === MAX_RESULTS ) return results;
		}
	}
	return results;
}
