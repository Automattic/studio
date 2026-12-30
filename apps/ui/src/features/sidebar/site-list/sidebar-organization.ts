import { useQueries } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { formatRemoteSite, normalizeChannelSiteUrl } from '@studio/providers';
import { createContext, useCallback, useEffect, useState } from 'react';
import { useConnector, type SiteDetails } from '@/data/core';
import { allRemoteConnectionsQuery } from '@/data/queries/use-remote-sites';
import { useSiteOrganizations } from '@/data/queries/use-site-organizations';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { createStoredValue } from '@/lib/stored-map';

const storedOrganization = createStoredValue< string >( 'studio-ui-sidebar-organization' );

interface SiteConnection {
	liveId: string;
	localSiteId: string;
}

export const siteUrlKey = ( url?: string ) =>
	normalizeChannelSiteUrl( url )?.replace( /^https?:/, '' );

function organizationSiteIds(
	homeId: string,
	siteUrls: string[],
	liveSites: SiteDetails[],
	connections: SiteConnection[]
) {
	const urls = new Set( siteUrls.map( siteUrlKey ).filter( Boolean ) );
	const ids = new Set( [ homeId ] );
	for ( const site of liveSites ) {
		if ( urls.has( siteUrlKey( site.url ) ) ) ids.add( site.id );
	}
	for ( const { liveId, localSiteId } of connections ) {
		if ( ids.has( liveId ) ) ids.add( localSiteId );
	}
	return ids;
}

export function useSidebarOrganization( {
	showSidebar,
	liveSites,
	liveSitesLoading,
	hasLocalSites,
	localSitesLoading,
	activeSiteId,
}: {
	showSidebar: boolean;
	liveSites: SiteDetails[];
	liveSitesLoading: boolean;
	hasLocalSites: boolean;
	localSitesLoading: boolean;
	activeSiteId?: string;
} ) {
	const connector = useConnector();
	const multiplayer = !! useUserPreferences().data?.multiplayer;
	const enabled = showSidebar && multiplayer;
	const providers =
		enabled && connector.capabilities.localMachine && hasLocalSites
			? [
					...new Set(
						liveSites.flatMap( ( site ) => ( site.liveRemote ? [ site.liveRemote.provider ] : [] ) )
					),
			  ]
			: [];
	const results = useQueries( {
		queries: providers.map( ( provider ) => allRemoteConnectionsQuery( connector, provider ) ),
	} );
	const connections = results.flatMap( ( result, index ) =>
		( result.data ?? [] ).map( ( { id, localSiteId } ) => ( {
			liveId: formatRemoteSite( providers[ index ], id ),
			localSiteId,
		} ) )
	);

	const [ selectedId, setSelectedId ] = useState( () => storedOrganization.get() );
	const select = useCallback( ( id?: string ) => {
		setSelectedId( id );
		if ( id ) storedOrganization.set( id );
		else storedOrganization.delete();
	}, [] );
	const organizationReads = useSiteOrganizations( enabled ? liveSites : [] );
	const organizations = organizationReads.flatMap( ( { site, result } ) =>
		result.data ? [ { site, ...result.data } ] : []
	);
	const selected = organizations.find( ( { site } ) => site.id === selectedId );
	const siteIds =
		selected && organizationSiteIds( selected.site.id, selected.sites, liveSites, connections );
	const outside = !! ( siteIds && activeSiteId && ! siteIds.has( activeSiteId ) );
	const connectionsLoading = localSitesLoading || results.some( ( result ) => result.isLoading );
	const pathname = useRouterState( { select: ( state ) => state.location.pathname } );
	// Switching scopes leaves the current workspace alone until the next navigation.
	const [ selectionPath, setSelectionPath ] = useState< string | undefined >( pathname );
	if ( selectionPath !== undefined && selectionPath !== pathname ) setSelectionPath( undefined );
	const switchHome = outside && selectionPath !== pathname && ! connectionsLoading;
	useEffect( () => {
		if ( switchHome ) {
			select();
		}
	}, [ switchHome, select ] );
	// No result yet (including a failed read) is not a reason to forget a saved selection.
	const selectedRead = organizationReads.find( ( { site } ) => site.id === selectedId )?.result;
	const selectionGone =
		! liveSitesLoading && ! liveSites.some( ( site ) => site.id === selectedId );
	const noOrganization =
		selectedRead?.isSuccess && ! selectedRead.isFetching && selectedRead.data === null;
	useEffect( () => {
		if ( enabled && selectedId && ( selectionGone || noOrganization ) ) select();
	}, [ enabled, selectedId, selectionGone, noOrganization, select ] );

	return {
		enabled,
		liveSites,
		eligibleHomes: organizationReads.flatMap( ( { site, result } ) =>
			! site.agentsOnly && result.isSuccess && result.data === null ? [ site ] : []
		),
		organizations,
		selected: switchHome ? undefined : selected,
		siteIds: switchHome ? undefined : siteIds,
		connections,
		connectionsLoading,
		connectionsError: results.some( ( result ) => result.isError && ! result.data ),
		select: ( id?: string ) => {
			setSelectionPath( pathname );
			select( id );
		},
	};
}

export type SidebarOrganization = ReturnType< typeof useSidebarOrganization >;
export const SidebarOrganizationContext = createContext< SidebarOrganization | null >( null );
