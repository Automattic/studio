import { useQueries } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { formatRemoteSite } from '@studio/providers';
import { createContext, useCallback, useEffect, useState } from 'react';
import { useConnector, type SiteDetails } from '@/data/core';
import { allRemoteConnectionsQuery } from '@/data/queries/use-remote-sites';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { createStoredValue } from '@/lib/stored-map';

const storedOrganization = createStoredValue< string >( 'studio-ui-sidebar-organization' );

interface SiteConnection {
	liveId: string;
	localSiteId: string;
}

function organizationSiteIds( liveSiteId: string, connections: SiteConnection[] ) {
	return new Set( [
		liveSiteId,
		...connections
			.filter( ( { liveId } ) => liveId === liveSiteId )
			.map( ( connection ) => connection.localSiteId ),
	] );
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
	const connections = results.every( ( result ) => result.data !== undefined )
		? results.flatMap( ( result, index ) =>
				result.data!.map( ( { id, localSiteId } ) => ( {
					liveId: formatRemoteSite( providers[ index ], id ),
					localSiteId,
				} ) )
		  )
		: [];

	const [ selectedId, setSelectedId ] = useState( () => storedOrganization.get() );
	const select = useCallback( ( id?: string ) => {
		setSelectedId( id );
		if ( id ) storedOrganization.set( id );
		else storedOrganization.delete();
	}, [] );
	const organizations = enabled
		? liveSites.filter( ( site ) => site.liveRemote && site.agents?.length )
		: [];
	const site = organizations.find( ( site ) => site.id === selectedId );
	const siteIds = site && organizationSiteIds( site.id, connections );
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
	useEffect( () => {
		if ( enabled && selectedId && ! site && ! liveSitesLoading ) select();
	}, [ enabled, selectedId, site, liveSitesLoading, select ] );

	return {
		enabled,
		organizations,
		site: switchHome ? undefined : site,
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
