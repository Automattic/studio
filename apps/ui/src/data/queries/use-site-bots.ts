import { useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';

/** The bots of a local site, none while they load. */
export function useSiteBots( siteId: string | undefined ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ 'site-bots', siteId ],
		queryFn: () => connector.getSiteBots( siteId ?? '' ),
		enabled: !! siteId,
		staleTime: 60_000,
	} ).data;
}
