import fs from 'fs/promises';
import { extractAiSessionIdFromFilePath } from '@studio/agent/node/sessions/file-naming';
import { listSessionFilesRecursively, readPiFileEntries } from '@studio/agent/node/sessions/store';
import {
	getMessageSearchQuery,
	searchMessagesInSessions,
} from '@studio/agent/protocol/sessions/message-search';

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
		async ( session ) => {
			const entries = await readPiFileEntries( session.filePath, signal );
			const header = entries[ 0 ] as { type?: string; id?: string } | undefined;
			return header?.type === 'session' && header.id === session.id ? entries : [];
		},
		signal
	);
}
