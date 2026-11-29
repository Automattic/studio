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

export const MESSAGE_SEARCH_RESULT_LIMIT = 20;
const SNIPPET_LENGTH = 120;
const SNIPPET_CONTEXT = 20;

export interface SearchableMessage {
	entryId: string;
	text: string;
	normalized: string;
}

export class SearchableMessageCache {
	private readonly entries = new Map<
		string,
		{ version: string; messages: SearchableMessage[]; bytes: number; search?: number }
	>();
	private bytes = 0;
	private search = 0;

	constructor( private readonly limit = 16 * 1024 * 1024 ) {}

	beginSearch() {
		return ++this.search;
	}

	delete( key: string ) {
		const entry = this.entries.get( key );
		if ( entry ) this.bytes -= entry.bytes;
		this.entries.delete( key );
	}

	get( key: string, version: string, search?: number ): SearchableMessage[] | undefined {
		const entry = this.entries.get( key );
		if ( ! entry ) return undefined;
		if ( entry.version !== version ) {
			this.delete( key );
			return undefined;
		}
		entry.search = search;
		this.entries.delete( key );
		this.entries.set( key, entry );
		return entry.messages;
	}

	set( key: string, version: string, messages: SearchableMessage[], search?: number ) {
		this.delete( key );
		const bytes = messages.reduce(
			( total, message ) => total + 2 * ( message.text.length + message.normalized.length ) + 64,
			128 + key.length * 2
		);
		if ( bytes > this.limit ) return;
		while ( this.bytes + bytes > this.limit ) {
			// A full-history scan should not evict the earlier chats it just cached.
			let oldest: string | undefined;
			for ( const [ candidate, entry ] of this.entries ) {
				if ( search === undefined || entry.search !== search ) {
					oldest = candidate;
					break;
				}
			}
			if ( ! oldest ) break;
			this.delete( oldest );
		}
		if ( this.bytes + bytes > this.limit ) return;
		this.entries.set( key, { version, messages, bytes, search } );
		this.bytes += bytes;
	}
}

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

export function prepareSearchableMessages( entries: SessionEntry[] ): SearchableMessage[] {
	const messages: SearchableMessage[] = [];
	for ( let index = entries.length - 1; index >= 0; index-- ) {
		const entry = entries[ index ];
		if ( ! entry?.id ) continue;
		const text = plainChatMessageText( searchableText( entries, index ) );
		if ( text ) {
			const entryId = isStudioCustomEntryOfType( entry, 'studio.user_prompt' )
				? entry.data?.inputId ?? entry.id
				: entry.id;
			messages.push( { entryId, text, normalized: text.toLowerCase() } );
		}
	}
	return messages;
}

export async function searchPreparedMessagesInSessions< T extends Pick< AiSessionSummary, 'id' > >(
	query: string,
	sessions: readonly T[],
	loadMessages: ( session: T ) => Promise< SearchableMessage[] >,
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
		for ( const { entryId, text, normalized } of messages ) {
			if ( ++examined % 128 === 0 && performance.now() - lastYield > 8 ) {
				await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
				signal?.throwIfAborted();
				lastYield = performance.now();
			}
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
				entryId,
				snippet: `${ start ? '…' : '' }${ text.slice( start, end ).trim() }${
					text.length > end ? '…' : ''
				}`,
			} );
			if ( results.length > MESSAGE_SEARCH_RESULT_LIMIT ) return results;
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
