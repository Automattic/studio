import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { formatRemoteSite, type SitesProviderId } from '@studio/providers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { fetchLiveSite, updateSidebarSite } from '@/data/queries/use-live-sites';
import { allRemoteConnectionsQuery } from '@/data/queries/use-remote-sites';
import { useSites } from '@/data/queries/use-sites';
import { useOpenSite } from '@/data/use-open-site';
import type { AccountSite } from '@studio/common/lib/remote-sites';

export function useLocalCopies( provider: SitesProviderId, enabled: boolean ) {
	const connector = useConnector();
	const sites = useSites();
	const connections = useQuery( { ...allRemoteConnectionsQuery( connector, provider ), enabled } );
	const byRemote = useMemo( () => {
		const local = new Map( sites.data?.map( ( site ) => [ site.id, site ] ) );
		const result = new Map< string | number, NonNullable< typeof sites.data > >();
		for ( const connection of connections.data ?? [] ) {
			const copy = connection.localSiteId && local.get( connection.localSiteId );
			if ( ! copy ) continue;
			const copies = result.get( connection.id ) ?? [];
			if ( ! copies.includes( copy ) ) copies.push( copy );
			result.set( connection.id, copies );
		}
		return result;
	}, [ sites.data, connections.data ] );
	const sitesFailed = sites.isError || ( sites.isPending && sites.isFetched );
	const connectionsFailed =
		connections.isError || ( connections.isPending && connections.isFetched );
	return {
		byRemote,
		refresh: connections.refetch,
		// A cached empty list can predate a new connection.
		loading: sites.isFetching || connections.isFetching,
		error: sitesFailed || connectionsFailed,
		retry() {
			if ( sitesFailed ) void sites.refetch();
			if ( connectionsFailed ) void connections.refetch();
		},
	};
}

export function useOpenHostedSite() {
	const connector = useConnector();
	const queryClient = useQueryClient();

	const openSite = useOpenSite();
	return async (
		provider: SitesProviderId,
		remote: AccountSite,
		options?: {
			save?: boolean;
			place?: ( id: string ) => void;
			isOpen?: () => boolean;
		}
	) => {
		const id = formatRemoteSite( provider, remote.id );

		try {
			if ( options?.save || remote.inSidebar === false ) {
				await connector.addRemoteSite( provider, remote );
				void connector.trackEvent( TRACKS_EVENTS.REMOTE_SITE_ADDED, { provider } );
				await options?.place?.( id );
				await updateSidebarSite( queryClient, provider, remote.id, true );
			}
			const site = await fetchLiveSite( queryClient, connector, id );
			if ( ! site ) throw new Error( __( 'This site is no longer available.' ) );
			if ( ! options?.isOpen || options.isOpen() ) openSite( site );
		} catch ( error ) {
			toast.error( __( 'Couldn’t open site' ), { description: getErrorMessage( error ) } );
		}
	};
}
