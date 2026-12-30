import { useMemo } from 'react';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getSiteDisplayName } from '@/data/site-display-name';
import type { SiteDetails } from '@/data/core';
import type { SidebarSiteSort } from '@studio/common/lib/user-settings/preferences';

export function useOrderedWorkspaceSites( local: SiteDetails[] | undefined, live: SiteDetails[] ) {
	const { siteNames, siteSort, siteOrder } = useSidebarPreferences();
	return useMemo(
		() =>
			sortSidebarSites(
				[
					...( local ?? [] ),
					...live.map( ( site ) =>
						siteNames?.[ site.id ] ? { ...site, name: siteNames[ site.id ] } : site
					),
				],
				siteSort,
				siteOrder
			),
		[ local, live, siteNames, siteSort, siteOrder ]
	);
}

export function getSiteRowName( site: SiteDetails ) {
	return isLiveSiteId( site.id ) ? getRemoteSiteName( site ) : getSiteDisplayName( site.name );
}

/** The sites with a namesake in the other place: usually a live site and its copy on this computer. */
export function findNamesakes( sites: SiteDetails[] ) {
	const key = ( site: SiteDetails ) => getSiteRowName( site ).trim().toLocaleLowerCase();
	const [ live, local ] = [ true, false ].map(
		( isLive ) =>
			new Set( sites.filter( ( site ) => isLiveSiteId( site.id ) === isLive ).map( key ) )
	);
	return new Set(
		sites
			.filter( ( site ) => live.has( key( site ) ) && local.has( key( site ) ) )
			.map( ( { id } ) => id )
	);
}

function siteStatus( site: SiteDetails ) {
	if ( ! isLiveSiteId( site.id ) ) return site.running ? 0 : 4;
	const rank = { public: 0, 'coming-soon': 1, private: 2 };
	return site.liveVisibility ? rank[ site.liveVisibility ] : 3;
}

function siteDomain( site: SiteDetails ) {
	if ( site.customDomain ) return site.customDomain;
	return site.url && URL.canParse( site.url ) ? new URL( site.url ).hostname : '';
}

export function sortSidebarSites(
	sites: SiteDetails[],
	sort: SidebarSiteSort,
	savedOrder?: string[]
) {
	const collator = new Intl.Collator( undefined, { numeric: true, sensitivity: 'accent' } );
	const names = new Map( sites.map( ( site ) => [ site.id, getSiteRowName( site ) ] ) );
	const byName = ( a: SiteDetails, b: SiteDetails ) =>
		collator.compare( names.get( a.id )!, names.get( b.id )! );
	const ranks = new Map( savedOrder?.map( ( id, index ) => [ id, index ] ) );
	const last = Number.MAX_SAFE_INTEGER;
	const rank = ( site: SiteDetails ) =>
		( savedOrder?.length ? ranks.get( site.id ) : site.sortOrder ) ?? last;
	const manual = [ ...sites ].sort( ( a, b ) => rank( a ) - rank( b ) || byName( a, b ) );
	switch ( sort ) {
		case 'name':
			return manual.sort( byName );
		case 'type':
			return manual.sort(
				( a, b ) => Number( isLiveSiteId( a.id ) ) - Number( isLiveSiteId( b.id ) )
			);
		case 'domain': {
			const domains = new Map( sites.map( ( site ) => [ site.id, siteDomain( site ) ] ) );
			return manual.sort( ( a, b ) => {
				const first = domains.get( a.id )!;
				const second = domains.get( b.id )!;
				return first && second
					? collator.compare( first, second )
					: Number( !! second ) - Number( !! first );
			} );
		}
		case 'created': {
			const dates = new Map(
				sites.map( ( site ) => {
					const time = Date.parse( site.liveCreatedAt ?? '' );
					return [ site.id, Number.isFinite( time ) ? time : Number.MIN_SAFE_INTEGER ] as const;
				} )
			);
			return manual.sort( ( a, b ) => dates.get( b.id )! - dates.get( a.id )! );
		}
		case 'status':
			return manual.sort( ( a, b ) => siteStatus( a ) - siteStatus( b ) );
		case 'manual':
			return manual;
	}
}
