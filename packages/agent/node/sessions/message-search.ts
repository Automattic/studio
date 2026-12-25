import { hash } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { readNonEmptyLines } from './read-lines';
import { fingerprint as sessionFileFingerprint } from './summary-cache';
import { extractAiSessionIdFromFilePath } from '@studio/agent/node/sessions/file-naming';
import {
	listSessionFilesRecursively,
	streamPiFileEntries,
} from '@studio/agent/node/sessions/store';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import {
	getMessageSearchQuery,
	searchMessagesInSessions,
} from '@studio/agent/protocol/sessions/message-search';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export async function readSearchEntries(
	filePath: string,
	sessionId: string,
	signal?: AbortSignal
) {
	const entries: SessionEntry[] = [];
	try {
		for await ( const entry of streamPiFileEntries( filePath, signal ) ) {
			if ( ! entries.length ) {
				const header = entry as { type?: string; id?: string };
				if ( header.type !== 'session' || header.id !== sessionId ) return [];
			}
			// Keep entry boundaries for legacy question batches, without retaining media payloads.
			if ( entry.type === 'message' ) {
				if ( entry.message.role === 'assistant' ) {
					entry.message.content = entry.message.content.filter(
						( block ) => block.type === 'text'
					);
				} else if ( 'content' in entry.message ) {
					entry.message.content = [];
				}
				if ( 'details' in entry.message ) delete entry.message.details;
			} else if ( isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) && entry.data ) {
				entry.data = {
					source: entry.data.source,
					text: entry.data.text,
					attachments: entry.data.attachments?.map( ( file ) => ( {
						kind: 'file',
						name: file.name,
					} ) ),
					visualAnnotations: entry.data.visualAnnotations?.map( ( note ) => ( {
						comment: note.comment,
					} ) ),
				};
			} else if ( isStudioCustomEntryOfType( entry, 'studio.agent_question' ) && entry.data ) {
				entry.data = {
					question: entry.data.question,
					selectedLabel: entry.data.selectedLabel,
					options: [],
				};
			} else if ( entry.type === 'custom' ) {
				entry.data = undefined;
			} else if ( entry.type === 'custom_message' ) {
				entry.content = [];
				delete entry.details;
			} else if ( entry.type === 'context_edit' ) {
				entry.replacement = null;
			} else if ( entry.type === 'compaction' || entry.type === 'branch_summary' ) {
				entry.summary = '';
				delete entry.details;
				if ( entry.type === 'compaction' ) delete entry.systemMessage;
			}
			entries.push( entry );
		}
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) return [];
		throw error;
	}
	return entries;
}

async function readHeaderId( filePath: string ): Promise< string | undefined > {
	try {
		for await ( const line of readNonEmptyLines( filePath ) ) {
			const header = JSON.parse( line );
			return header?.type === 'session' ? header.id : header?.sessionId;
		}
	} catch {
		// A missing or unreadable session has no searchable header.
	}
}

// Extending a query can only narrow the matches. Remember the latest misses
// as digests so the cache holds no messages, snippets, paths or search text.
const MAX_MISSES = 4096;
const REFINEMENT_WINDOW_MS = 5000;

interface SearchMisses {
	queryDigest: string;
	length: number;
	misses: Set< string >;
	expiresAt: number;
	timer: NodeJS.Timeout;
}

let generation = 0;
let lastSearch: SearchMisses | undefined;

async function searchFileKey( id: string, filePath: string ) {
	try {
		const fingerprint = await sessionFileFingerprint( filePath );
		return hash( 'sha256', JSON.stringify( [ id, filePath, fingerprint ] ) );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) return;
		throw error;
	}
}

function clearLastSearch() {
	clearTimeout( lastSearch?.timer );
	lastSearch = undefined;
}

export async function searchSessionMessages(
	root: string,
	query: unknown,
	sessionIds: unknown,
	signal?: AbortSignal
) {
	// An older search must not repopulate the cache after a newer one clears it.
	const current = ++generation;
	const previous = lastSearch;
	clearLastSearch();
	const term = getMessageSearchQuery( query );
	if ( term.length < 2 || ! Array.isArray( sessionIds ) || ! sessionIds.length ) return [];
	signal?.throwIfAborted();
	const ids = [ ...new Set( sessionIds.filter( ( id ): id is string => typeof id === 'string' ) ) ];
	const eligible = new Set( ids );
	const files = await listSessionFilesRecursively( root );
	signal?.throwIfAborted();
	const paths = new Map< string, string >();
	const remaining: string[] = [];
	for ( const file of files ) {
		const id = extractAiSessionIdFromFilePath( file );
		if ( eligible.has( id ) ) paths.set( id, file );
		else remaining.push( file );
	}
	if ( paths.size < ids.length ) {
		for ( const file of remaining ) {
			signal?.throwIfAborted();
			const id = await readHeaderId( file );
			if ( id && eligible.has( id ) && ! paths.has( id ) ) paths.set( id, file );
			if ( paths.size === ids.length ) break;
		}
	}
	const sessions = ids.flatMap( ( id ) => {
		const filePath = paths.get( id );
		return filePath ? [ { id, filePath } ] : [];
	} );
	const digest = ( text: string ) => hash( 'sha256', JSON.stringify( [ root, text ] ) );
	const refinement =
		previous &&
		previous.expiresAt > performance.now() &&
		digest( term.slice( 0, previous.length ) ) === previous.queryDigest;
	const checked = new Map< string, string >();
	const results = await searchMessagesInSessions(
		term,
		sessions,
		async ( { id, filePath } ) => {
			if ( checked.size >= MAX_MISSES ) return readSearchEntries( filePath, id, signal );

			// Compare the stamp from before the original read with a fresh one
			// at reuse, so even changes during the read invalidate the miss.
			const key = await searchFileKey( id, filePath );
			signal?.throwIfAborted();
			if ( ! key ) return [];
			const skip = refinement && previous.misses.has( key );
			const entries = skip ? [] : await readSearchEntries( filePath, id, signal );
			if ( skip || entries.length ) checked.set( id, key );
			return entries;
		},
		signal
	);
	for ( const { sessionId } of results ) checked.delete( sessionId );
	const expiresAt = refinement ? previous.expiresAt : performance.now() + REFINEMENT_WINDOW_MS;
	const lifetime = expiresAt - performance.now();
	if ( current === generation && checked.size && lifetime > 0 ) {
		lastSearch = {
			queryDigest: digest( term ),
			length: term.length,
			misses: new Set( checked.values() ),
			expiresAt,
			timer: setTimeout( clearLastSearch, lifetime ).unref(),
		};
	}
	return results;
}
