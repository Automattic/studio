import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import {
	getDefaultSidebarChatSort,
	type SidebarPinnedSort,
	type SidebarChatSort,
} from '@studio/common/lib/user-settings/preferences';
import { getEnvironmentLabel } from '@/data/site-environment';
import { getSiteRowName } from './site-order';
import { chatPinKey, orderChats, sitePinKey } from '@/data/queries/use-sidebar-pins';
import type { AiSessionSummary, SiteDetails } from '@/data/core';

export type SiteRow = {
	site: SiteDetails;
	sessionIds: string[];
	// Non-archived, most recent first.
	chats: AiSessionSummary[];
};

export type SiteEntry = { id: string; primary: SiteRow; places: SiteRow[] };

export function groupSiteRows(
	rows: SiteRow[],
	connections: readonly { liveId: string; localSiteId: string }[]
): SiteEntry[] {
	const byId = new Map( rows.map( ( row, index ) => [ row.site.id, { row, index } ] ) );
	const neighbors = new Map< string, string[] >();
	for ( const { liveId, localSiteId } of connections ) {
		if ( ! byId.has( liveId ) || ! byId.has( localSiteId ) ) continue;
		for ( const [ id, other ] of [
			[ liveId, localSiteId ],
			[ localSiteId, liveId ],
		] ) {
			const adjacent = neighbors.get( id ) ?? [];
			adjacent.push( other );
			neighbors.set( id, adjacent );
		}
	}

	const seen = new Set< string >();
	return rows.flatMap( ( row ) => {
		if ( seen.has( row.site.id ) ) return [];
		if ( ! neighbors.has( row.site.id ) ) {
			return [ { id: row.site.id, primary: row, places: [ row ] } ];
		}
		const ids = new Set( [ row.site.id ] );
		for ( const id of ids ) {
			for ( const other of neighbors.get( id ) ?? [] ) ids.add( other );
		}
		const places = [ ...ids ]
			.map( ( id ) => byId.get( id )! )
			.sort( ( a, b ) => a.index - b.index )
			.map( ( place ) => place.row );
		const primary =
			places.find(
				( { site } ) => site.liveRemote && ! getEnvironmentLabel( site.liveRemote.site )
			) ??
			places.find( ( { site } ) => site.liveRemote ) ??
			row;
		for ( const id of ids ) seen.add( id );
		return [ { id: primary.site.id, primary, places } ];
	} );
}

export type PinnedItem =
	| { key: string; row: SiteRow; session?: undefined; siteName?: undefined }
	| { key: string; row?: undefined; session: AiSessionSummary; siteName?: string };

// Recent is a shortcut to the latest chats; every chat is also under its site.
const RECENT_CHATS_LIMIT = 10;

function getTimestamp( session: AiSessionSummary | undefined ): number {
	return session ? Date.parse( session.updatedAt ) || 0 : 0;
}

function byMostRecent( a: AiSessionSummary, b: AiSessionSummary ): number {
	return getTimestamp( b ) - getTimestamp( a );
}

// Drafts stay in the site's workspace until the first message is sent.
// With Multiplayer mode off, the default channel's main chat is listed like any other chat, and
// the chats of other channels aren't.
export function getListedSessions(
	sessions: AiSessionSummary[] | undefined,
	multiplayer?: boolean
): AiSessionSummary[] | undefined {
	return sessions?.filter(
		( session ) =>
			session.firstPrompt && ! ( multiplayer ? session.isChannelMain : session.channelId )
	);
}

export function createSiteRows(
	sites: SiteDetails[] | undefined,
	sessions: AiSessionSummary[] | undefined
): SiteRow[] {
	const rows: SiteRow[] = ( sites ?? [] ).map( ( site ) => ( {
		site,
		sessionIds: [],
		chats: [],
	} ) );
	const rowsBySiteId = new Map( rows.map( ( row ) => [ row.site.id, row ] ) );

	for ( const session of sessions ?? [] ) {
		const ownerSite = findAiSessionOwnerSite( sites, session );
		const row = ownerSite ? rowsBySiteId.get( ownerSite.id ) : undefined;
		if ( ! row ) {
			continue;
		}
		row.sessionIds.push( session.id );
		if ( ! session.archived ) {
			row.chats.push( session );
		}
	}

	for ( const row of rows ) {
		row.chats.sort( byMostRecent );
	}

	return rows;
}

export function scopeSidebarCollections(
	rows: SiteRow[],
	sessions: AiSessionSummary[] | undefined,
	siteIds: ReadonlySet< string > | undefined
): [ SiteRow[], AiSessionSummary[] | undefined ] {
	if ( ! siteIds ) return [ rows, sessions ];
	const visible = rows.filter( ( { site } ) => siteIds.has( site.id ) );
	const sessionIds = new Set( visible.flatMap( ( row ) => row.sessionIds ) );
	return [ visible, sessions?.filter( ( session ) => sessionIds.has( session.id ) ) ];
}

function findSessionSiteRow( rows: SiteRow[], sessionId: string ): SiteRow | undefined {
	return rows.find( ( row ) => row.sessionIds.includes( sessionId ) );
}

// The site a chat, conversation or new-chat route belongs to, and the site whose own page
// (overview or settings) is open.
export function getActiveSiteKeys(
	rows: SiteRow[],
	{
		activeSessionId,
		activeSiteId,
		pathname,
	}: { activeSessionId?: string; activeSiteId?: string; pathname: string }
): { chat?: string; context?: string } {
	// A live site's id has a colon, which the path may carry encoded.
	const path = decodeURIComponent( pathname );
	const chat =
		( activeSessionId ? findSessionSiteRow( rows, activeSessionId )?.site.id : undefined ) ||
		( activeSiteId &&
		( path === `/sites/${ activeSiteId }/new` ||
			path.startsWith( `/sites/${ activeSiteId }/conversations/` ) )
			? activeSiteId
			: undefined );
	const settings =
		activeSiteId && path === `/sites/${ activeSiteId }/settings` ? activeSiteId : undefined;
	const context =
		settings ?? ( activeSiteId && path === `/sites/${ activeSiteId }` ? activeSiteId : undefined );
	return { chat, context };
}

// Pinned sites and chats move out of their usual place into the Pinned group.
export function getSidebarCollections(
	rows: SiteRow[],
	sessions: AiSessionSummary[] | undefined,
	{
		pins,
		chatOrder,
		pinnedSort = 'type',
		chatSort = getDefaultSidebarChatSort( chatOrder ),
		chatSortForSite,
	}: {
		pins: string[];
		chatOrder: Record< string, string[] | undefined >;
		pinnedSort?: SidebarPinnedSort;
		chatSort?: SidebarChatSort;
		chatSortForSite?: ( siteId: string ) => SidebarChatSort | undefined;
	}
) {
	const pinned = new Set( pins );
	const isChatPinned = ( session: AiSessionSummary ) => pinned.has( chatPinKey( session.id ) );
	const rowsById = new Map( rows.map( ( row ) => [ row.site.id, row ] ) );
	const sessionsById = new Map( ( sessions ?? [] ).map( ( session ) => [ session.id, session ] ) );

	const pinnedItems = [ ...pinned ].flatMap< PinnedItem >( ( key ) => {
		const id = key.slice( key.indexOf( ':' ) + 1 );
		const row = key === sitePinKey( id ) ? rowsById.get( id ) : undefined;
		const session = key === chatPinKey( id ) ? sessionsById.get( id ) : undefined;
		if ( row ) {
			return [ { key, row } ];
		}
		if ( ! session || session.archived ) return [];
		const site = findSessionSiteRow( rows, session.id )?.site;
		return [ { key, session, siteName: site ? getSiteRowName( site ) : undefined } ];
	} );
	if ( pinnedSort === 'type' ) {
		pinnedItems.sort( ( a, b ) => Number( !! b.row ) - Number( !! a.row ) );
	}
	const siteRows = rows.filter( ( row ) => ! pinned.has( sitePinKey( row.site.id ) ) );
	const chatsBySite = new Map(
		rows.map( ( row ) => {
			const siteId = row.site.id;
			const sort = pinned.has( sitePinKey( siteId ) )
				? chatSort
				: chatSortForSite?.( siteId ) ?? chatSort;
			return [
				siteId,
				orderChats(
					row.chats.filter( ( session ) => ! isChatPinned( session ) ),
					sort === 'manual' ? chatOrder[ siteId ] : undefined
				),
			];
		} )
	);

	const openChats = ( sessions ?? [] )
		.filter( ( session ) => ! session.archived )
		.sort( byMostRecent );
	const recentChats = openChats
		.filter( ( session ) => ! isChatPinned( session ) )
		.slice( 0, RECENT_CHATS_LIMIT );

	return { pinnedItems, siteRows, chatsBySite, recentChats };
}

// Opening a site unfolds its chats and, unless the user turned it off, folds
// the others.
export function revealSite(
	revealed: ReadonlySet< string >,
	siteId: string,
	autoCollapse: boolean
): ReadonlySet< string > {
	return new Set( autoCollapse ? [ siteId ] : [ ...revealed, siteId ] );
}

// Clicking the open site again folds it.
export function toggleRevealedSite(
	revealed: ReadonlySet< string >,
	siteId: string,
	activeSiteKey: string | undefined,
	autoCollapse: boolean
): ReadonlySet< string > {
	return siteId === activeSiteKey && revealed.has( siteId )
		? new Set( [ ...revealed ].filter( ( id ) => id !== siteId ) )
		: revealSite( revealed, siteId, autoCollapse );
}

export function hasSeveralUnfoldedSites(
	siteRows: SiteRow[],
	chatsBySite: Map< string, AiSessionSummary[] >,
	revealed: ReadonlySet< string >,
	hasExtraContent?: ( siteId: string ) => boolean
): boolean {
	return (
		siteRows.filter(
			( row ) =>
				revealed.has( row.site.id ) &&
				( !! chatsBySite.get( row.site.id )?.length || hasExtraContent?.( row.site.id ) )
		).length > 1
	);
}

export { mergeVisibleOrder } from '@studio/common/lib/user-settings/sidebar-sections';
