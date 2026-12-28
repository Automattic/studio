import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import type { SiteDetails } from '@/data/core';
import type { SiteAgent } from '@studio/providers';

export const SITE_AGENTS_QUERY_KEY = [ 'site-agents' ] as const;
const siteAgentsQueryKey = ( siteId: string | undefined ) =>
	[ ...SITE_AGENTS_QUERY_KEY, siteId ] as const;

/**
 * The agents the open chat's site offers. A live site's come with the site. A local site's are read
 * once per run of its server, and one whose agents can't be read has none.
 */
export function useSiteAgents( site: SiteDetails | undefined ): SiteAgent[] | undefined {
	const connector = useConnector();
	const isLocal = !! site && ! site.liveRemote;
	const { data } = useQuery( {
		queryKey: siteAgentsQueryKey( site?.id ),
		queryFn: () => connector.getSiteAgents( site!.id ),
		enabled: isLocal && site.running,
		staleTime: Infinity,
		retry: false,
		meta: { persist: false },
	} );
	return isLocal ? data : site?.agents;
}

/** Expires a site's agents when it stops, and reads expired ones again once it runs, for an open chat. */
export function updateSiteAgents( queryClient: QueryClient, siteId: string, running: boolean ) {
	const queryKey = siteAgentsQueryKey( siteId );
	if ( running ) {
		void queryClient.refetchQueries(
			{ queryKey, type: 'active', predicate: ( query ) => query.state.isInvalidated },
			{ cancelRefetch: false }
		);
	} else {
		void queryClient.invalidateQueries( { queryKey, refetchType: 'none' } );
	}
}
