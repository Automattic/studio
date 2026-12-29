import { useQueries, useQuery, type QueryClient } from '@tanstack/react-query';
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

/**
 * What the running ones of these sites can do, for a bot to be allowed. Read each time it's asked for,
 * since a plugin can add to it.
 */
export function useSiteAbilities( sites: SiteDetails[], enabled: boolean ) {
	const connector = useConnector();
	return useQueries( {
		queries: sites
			.filter( ( { running } ) => running )
			.map( ( { id } ) => ( {
				queryKey: [ ...siteAgentsQueryKey( id ), 'abilities' ],
				queryFn: () => connector.getSiteAbilities( id ),
				enabled,
				retry: false,
				meta: { persist: false },
			} ) ),
		combine: ( results ) => ( {
			// Sites share many of them.
			abilities: [
				...new Map(
					results
						.flatMap( ( { data = [] } ) => data )
						.map( ( ability ) => [ ability.name, ability ] )
				).values(),
			],
			isLoading: results.some( ( { isLoading } ) => isLoading ),
			isError: results.some( ( { isError } ) => isError ),
		} ),
	} );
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
