import { createStoredValue } from '@/lib/stored-map';

/**
 * Remembers the most recently visited site, and the chat last open in each
 * site, so the `/` index route and the sidebar return the user to them. Ids
 * are validated against live data when read, so a stale one (a deleted site,
 * an archived chat) just falls through.
 */

interface LastVisited {
	siteId?: string;
	sitesScreen?: boolean;
	knowledgeScreen?: { site?: string; page?: number };
	chats?: Record< string, string | null >;
}

const lastVisited = createStoredValue< LastVisited >( 'studio-ui-last-visited-v1' );

export function readLastVisited(): LastVisited {
	return lastVisited.get() ?? {};
}

export function rememberVisit( siteId: string, sessionId?: string | null ): void {
	const { chats } = readLastVisited();
	lastVisited.set( {
		siteId,
		chats: sessionId !== undefined ? { ...chats, [ siteId ]: sessionId } : chats,
	} );
}

export function rememberSitesScreen(): void {
	lastVisited.set( { ...readLastVisited(), sitesScreen: true, knowledgeScreen: undefined } );
}

export function rememberKnowledgeScreen(
	knowledgeScreen: NonNullable< LastVisited[ 'knowledgeScreen' ] >
): void {
	lastVisited.set( { ...readLastVisited(), sitesScreen: undefined, knowledgeScreen } );
}

/** The site's chat to reopen: the one last open, else its most recent. */
export function resumeChat< T extends { id: string } >(
	siteId: string,
	chats: T[]
): T | undefined {
	const lastId = readLastVisited().chats?.[ siteId ];
	if ( lastId === null ) return undefined;
	return chats.find( ( chat ) => chat.id === lastId ) ?? chats[ 0 ];
}
