import fs from 'fs/promises';
import { extractAiSessionIdFromFilePath } from '@studio/agent/node/sessions/file-naming';
import { listSessionFilesRecursively, readPiFileEntries } from '@studio/agent/node/sessions/store';
import {
	getMessageSearchQuery,
	prepareSearchableMessages,
	searchPreparedMessagesInSessions,
} from '@studio/agent/protocol/sessions/message-search';

// Cache the most recent chats, with a per-chat bound for very long transcripts.
const MAX_CACHED_CHATS = 32;
const MAX_CACHED_CHARACTERS = 250_000;
const cachedMessages = new Map< string, { version: string; messages: string[] } >();

async function fileVersion( filePath: string ): Promise< string | undefined > {
	try {
		const stat = await fs.stat( filePath, { bigint: true } );
		return `${ stat.mtimeNs }:${ stat.ctimeNs }:${ stat.size }`;
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) return undefined;
		throw error;
	}
}

async function readMessages(
	filePath: string,
	id: string,
	cacheable: boolean,
	signal?: AbortSignal
): Promise< string[] > {
	const version = await fileVersion( filePath );
	if ( ! version ) {
		cachedMessages.delete( filePath );
		return [];
	}
	const cacheVersion = `${ id }:${ version }`;
	const cached = cachedMessages.get( filePath );
	if ( cached?.version === cacheVersion ) return cached.messages;
	cachedMessages.delete( filePath );
	const entries = await readPiFileEntries( filePath, signal );
	const header = entries.find( ( entry ) => ( entry as { type: string } ).type === 'session' ) as
		| { id?: string }
		| undefined;
	if ( header?.id !== id ) return [];
	const messages = prepareSearchableMessages( entries );
	if (
		cacheable &&
		messages.reduce( ( size, text ) => size + text.length + 1, 0 ) <= MAX_CACHED_CHARACTERS &&
		( await fileVersion( filePath ) ) === version
	) {
		if ( cachedMessages.size >= MAX_CACHED_CHATS ) {
			const oldest = cachedMessages.keys().next();
			if ( ! oldest.done ) cachedMessages.delete( oldest.value );
		}
		cachedMessages.set( filePath, { version: cacheVersion, messages } );
	}
	return messages;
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
	const sessions = ids.flatMap( ( id, index ) => {
		const filePath = paths.get( id );
		return filePath ? [ { id, filePath, cacheable: index < MAX_CACHED_CHATS } ] : [];
	} );
	return searchPreparedMessagesInSessions(
		term,
		sessions,
		( session ) => readMessages( session.filePath, session.id, session.cacheable, signal ),
		signal
	);
}
