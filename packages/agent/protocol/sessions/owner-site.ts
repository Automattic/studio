import { formatRemoteSite } from '@studio/providers';
import type { StudioSiteSelectedData } from '@studio/agent/protocol/sessions/entry-types';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';

type OwnerRef = Pick< AiSessionSummary, 'ownerSiteId' | 'ownerSitePath' >;

// A session with an ownerSiteId never matches by path — a dead id must not
// rebind to a new site created at the same folder. Path matching only covers
// placements written before siteId existed.
export function aiSessionBelongsToSite(
	session: OwnerRef,
	site: { id: string; path?: string }
): boolean {
	return session.ownerSiteId
		? session.ownerSiteId === site.id
		: site.path !== undefined && session.ownerSitePath === site.path;
}

export function findAiSessionOwnerSite< T extends { id: string; path?: string } >(
	sites: T[] | undefined,
	session: OwnerRef | undefined
): T | undefined {
	if ( ! session ) {
		return undefined;
	}
	return sites?.find( ( site ) => aiSessionBelongsToSite( session, site ) );
}

// Resolve a list of sessions without scanning every site for each one.
export function createAiSessionOwnerLookup< T extends { id: string; path?: string } >(
	sites: T[] = []
) {
	const byId = new Map< string, T >();
	const byPath = new Map< string, T >();
	// Index backwards so the first match wins, just like findAiSessionOwnerSite.
	for ( let i = sites.length - 1; i >= 0; i-- ) {
		const site = sites[ i ];
		byId.set( site.id, site );
		if ( site.path !== undefined ) byPath.set( site.path, site );
	}
	return ( { ownerSiteId, ownerSitePath }: OwnerRef ) => {
		if ( ownerSiteId ) return byId.get( ownerSiteId );
		return ownerSitePath === undefined ? undefined : byPath.get( ownerSitePath );
	};
}

// The remote site a `studio.site_selected` entry names, as `<provider>:<id>`.
export function remoteSiteIdOf( data: StudioSiteSelectedData ): string | undefined {
	if ( data.remoteSite ) {
		return data.remoteSite;
	}
	return data.remote && data.wpcomSiteId !== undefined
		? formatRemoteSite( 'wpcom', data.wpcomSiteId )
		: undefined;
}
