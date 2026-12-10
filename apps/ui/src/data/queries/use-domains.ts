import { useMutation, useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';

const SITE_DOMAINS_QUERY_KEY = [ 'site-domains' ] as const;
const DOMAIN_SEARCH_QUERY_KEY = [ 'domain-search' ] as const;

// A WordPress.com site's domains, including the free address it was given.
export function useSiteDomains( remoteSiteId: number | undefined, enabled: boolean ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...SITE_DOMAINS_QUERY_KEY, remoteSiteId ],
		queryFn: () => connector.getSiteDomains( remoteSiteId! ),
		enabled: enabled && remoteSiteId !== undefined && !! connector.capabilities.domains,
		staleTime: 60_000,
		meta: { persist: false },
	} );
}

export function useDomainSearch( query: string, remoteSiteId: number | undefined ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...DOMAIN_SEARCH_QUERY_KEY, query, remoteSiteId ],
		queryFn: () => connector.searchDomains( query, remoteSiteId ),
		enabled: !! query,
		staleTime: 5 * 60_000,
		retry: false,
		refetchOnWindowFocus: false,
		meta: { persist: false },
	} );
}

export function useAddDomainToCart() {
	const connector = useConnector();
	return useMutation( {
		mutationFn: ( { domain, remoteSiteId }: { domain: string; remoteSiteId?: number } ) =>
			connector.addDomainToCart( domain, remoteSiteId ),
		onSuccess: ( checkout ) => void connector.openExternalUrl( checkout.checkoutUrl ),
	} );
}
