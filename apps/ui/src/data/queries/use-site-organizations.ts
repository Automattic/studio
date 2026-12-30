import { useQueries } from '@tanstack/react-query';
import { useConnector, type SiteDetails } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteOrganization } from '@studio/providers';

export function useSiteOrganizations( sites: SiteDetails[] ) {
	const connector = useConnector();
	const homes = sites.flatMap( ( site ) =>
		site.liveRemote && site.agents?.length ? [ { site, remote: site.liveRemote } ] : []
	);
	const results = useQueries( {
		queries: homes.map( ( { site, remote } ) => ( {
			queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'organization' ],
			queryFn: async () =>
				( await connector.runSitesAction( remote.provider, 'getOrganization', {
					site: String( remote.site.id ),
				} ) ) as SiteOrganization | null,
			staleTime: 60_000,
			retry: false,
			meta: { persist: false },
		} ) ),
	} );
	return homes.map( ( { site }, index ) => ( { site, result: results[ index ] } ) );
}
