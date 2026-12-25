import { setTimeout } from 'node:timers';
import { readNonEmptyLines } from './read-lines';
import { sessionFileFingerprint } from './summary-cache';
import { extractAiSessionIdFromFilePath } from '@studio/agent/node/sessions/file-naming';
import {
	listSessionFilesRecursively,
	streamPiFileEntries,
} from '@studio/agent/node/sessions/store';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import {
	getMessageSearchQuery,
	searchMessageTexts,
	searchTextInSessions,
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

// Keep only visible text between keystrokes. The first chats in search order
// get the space, so a list larger than the budget never evicts itself on every pass.
const MAX_SEARCH_CHARS = 16 * 1024 * 1024;
const MAX_SEARCH_FILES = 4096;
const searchCache = new Map< string, { filePath: string; fingerprint: string; text: string } >();
let cachedChars = 0;
let expiry: NodeJS.Timeout | undefined;

function* rememberSearchMessages(
	filePath: string,
	id: string,
	fingerprint: string,
	messages: Iterable< string >
) {
	const visible: string[] = [];
	let length = 0;
	for ( const text of messages ) {
		yield text;
		if ( text ) {
			length += text.length + 1;
			if ( length <= MAX_SEARCH_CHARS ) visible.push( text );
		}
	}
	// A match or cancellation stops iteration early. Only a complete scan reaches here.
	if (
		searchCache.has( id ) ||
		searchCache.size >= MAX_SEARCH_FILES ||
		cachedChars + length > MAX_SEARCH_CHARS
	) {
		return;
	}
	// Whitespace in each message is already flattened. A one-element join
	// can retain a substring's entire source, including hidden media.
	const text = visible.length === 1 ? structuredClone( visible[ 0 ] ) : visible.join( '\n' );
	searchCache.set( id, { filePath, fingerprint, text } );
	cachedChars += text.length;
	if ( ! expiry ) {
		expiry = setTimeout( () => {
			searchCache.clear();
			cachedChars = 0;
			expiry = undefined;
		}, 30_000 ).unref();
	}
}

async function readSearchMessages( filePath: string, id: string, signal?: AbortSignal ) {
	try {
		const before = await sessionFileFingerprint( filePath );
		signal?.throwIfAborted();
		const cached = searchCache.get( id );
		if ( cached ) {
			if ( cached.filePath === filePath && cached.fingerprint === before ) {
				return cached.text.split( '\n' );
			}
			searchCache.delete( id );
			cachedChars -= cached.text.length;
		}

		const entries = await readSearchEntries( filePath, id, signal );
		const messages = searchMessageTexts( entries );
		if (
			! entries.length ||
			searchCache.size >= MAX_SEARCH_FILES ||
			( await sessionFileFingerprint( filePath ) ) !== before
		) {
			return messages;
		}
		return rememberSearchMessages( filePath, id, before, messages );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) return [];
		throw error;
	}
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

export async function searchSessionMessages(
	root: string,
	query: unknown,
	sessionIds: unknown,
	signal?: AbortSignal
) {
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
	for ( const [ id, cached ] of searchCache ) {
		if ( paths.get( id ) !== cached.filePath ) {
			searchCache.delete( id );
			cachedChars -= cached.text.length;
		}
	}
	expiry?.refresh();
	return searchTextInSessions(
		term,
		sessions,
		( session ) => readSearchMessages( session.filePath, session.id, signal ),
		signal
	);
}
