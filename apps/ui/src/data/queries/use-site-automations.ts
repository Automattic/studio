import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type { SiteAutomation } from '@studio/providers';

const automationsKey = ( siteId: string ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'automations',
];

/** What bots do by themselves on each live site. Empty where the site doesn't show the user any. */
export function useSiteAutomations( sites: SiteDetails[] ) {
	const connector = useConnector();
	const results = useQueries( {
		queries: sites.map( ( { id, liveRemote } ) => ( {
			queryKey: automationsKey( id ),
			queryFn: async () =>
				( await connector.runSitesAction( liveRemote!.provider, 'automations', {
					site: String( liveRemote!.site.id ),
				} ) ) as SiteAutomation[],
			enabled: !! liveRemote,
			staleTime: 60_000,
			refetchInterval: ( { state }: { state: { data?: SiteAutomation[] } } ) =>
				state.data?.some( ( { running } ) => running ) ? 5_000 : false,
			retry: false,
			meta: { persist: false },
		} ) ),
	} );
	return results.map( ( { data, error, isFetching, refetch }, index ) => ( {
		site: sites[ index ],
		data,
		error,
		isFetching,
		refetch,
	} ) );
}

export function useChangeSiteAutomation( { id, liveRemote }: SiteDetails ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( input: { automation: string; change: 'pause' | 'resume' | 'delete' | 'run' } ) =>
			connector.runSitesAction( liveRemote!.provider, 'changeAutomation', {
				site: String( liveRemote!.site.id ),
				...input,
			} ),
		// Someone else may have changed it, so the site says what is there now.
		onSettled: () => queryClient.invalidateQueries( { queryKey: automationsKey( id ) } ),
	} );
}

/** Changes an automation's name, what it asks, or when it runs. */
export function useEditSiteAutomation( { id, liveRemote }: SiteDetails ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( input: {
			automation: string;
			step: string;
			name?: string;
			message?: string;
			schedule?: string;
		} ) =>
			connector.runSitesAction( liveRemote!.provider, 'editAutomation', {
				site: String( liveRemote!.site.id ),
				...input,
			} ),
		onSettled: () => queryClient.invalidateQueries( { queryKey: automationsKey( id ) } ),
	} );
}
