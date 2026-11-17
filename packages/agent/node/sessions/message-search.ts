import {
	getMessageSearchQuery,
	searchMessagesInSessions,
} from '@studio/agent/protocol/sessions/message-search';
import { listHydratedAiSessions } from './manage';
import { readPiFileEntries } from './store';

export async function searchSessionMessages( root: string, query: unknown, sessionIds: unknown ) {
	const term = getMessageSearchQuery( query );
	if ( term.length < 2 || ! Array.isArray( sessionIds ) || ! sessionIds.length ) return [];
	const eligible = new Set( sessionIds.filter( ( id ) => typeof id === 'string' ) );
	const sessions = ( await listHydratedAiSessions( root ) ).filter( ( session ) =>
		eligible.has( session.id )
	);
	return searchMessagesInSessions( term, sessions, ( session ) =>
		readPiFileEntries( session.filePath )
	);
}
