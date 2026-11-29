import fs from 'fs/promises';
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

async function readSearchEntries( filePath: string, sessionId: string, signal?: AbortSignal ) {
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
	let file;
	try {
		file = await fs.open( filePath, 'r' );
		const buffer = Buffer.alloc( 16 * 1024 );
		const { bytesRead } = await file.read( buffer, 0, buffer.length, 0 );
		const line = buffer.toString( 'utf8', 0, bytesRead ).split( '\n' ).find( Boolean );
		const header = line ? JSON.parse( line ) : undefined;
		return header?.type === 'session' ? header.id : header?.sessionId;
	} catch {
		return undefined;
	} finally {
		await file?.close();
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
	return searchMessagesInSessions(
		term,
		sessions,
		( session ) => readSearchEntries( session.filePath, session.id, signal ),
		signal
	);
}
