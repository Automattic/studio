import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { formatRemoteSite, type SitesProviderId } from '@studio/providers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { fetchLiveSite, updateSidebarSite } from '@/data/queries/use-live-sites';
import { allRemoteConnectionsQuery } from '@/data/queries/use-remote-sites';
import { useSites } from '@/data/queries/use-sites';
import { useOpenSite } from '@/data/use-open-site';
import type { AccountSite } from '@studio/common/lib/remote-sites';

export function useLocalCopies( provider: SitesProviderId, remoteId: string | number ) {
	const connector = useConnector();
	const sites = useSites();
	const connections = useQuery( allRemoteConnectionsQuery( connector, provider ) );
	const ids = new Set(
		connections.data?.filter( ( site ) => site.id === remoteId ).map( ( site ) => site.localSiteId )
	);
	const sitesFailed = sites.isError || ( sites.isPending && sites.isFetched );
	const connectionsFailed =
		connections.isError || ( connections.isPending && connections.isFetched );
	return {
		copies: sites.data?.filter( ( site ) => ids.has( site.id ) ) ?? [],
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
