import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useConnector, type SiteDetails } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteOrganization } from '@studio/providers';

const organizationQueryKey = ( id: string ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	id,
	'organization',
];

export function useUpdateSiteOrganization() {
	const connector = useConnector();
	const client = useQueryClient();
	return async ( site: SiteDetails, changes: SiteOrganization | null ) => {
		const remote = site.liveRemote!;
		const saved = ( await connector.runSitesAction( remote.provider, 'updateOrganization', {
			site: String( remote.site.id ),
			...( changes === null
				? { organization: 'null' }
				: { name: changes.name, sites: JSON.stringify( changes.sites ) } ),
		} ) ) as SiteOrganization | null;
		const queryKey = organizationQueryKey( site.id );
		await client.cancelQueries( { queryKey } );
		// Use the write result immediately, so a new home can be selected while it refreshes.
		client.setQueryData( queryKey, saved );
		void client.invalidateQueries( { queryKey } );
	};
}

export function useSiteOrganizations( sites: SiteDetails[] ) {
	const connector = useConnector();
	const homes = sites.flatMap( ( site ) =>
		site.liveRemote && site.agents?.length ? [ { site, remote: site.liveRemote } ] : []
	);
	const results = useQueries( {
		queries: homes.map( ( { site, remote } ) => ( {
			queryKey: organizationQueryKey( site.id ),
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
