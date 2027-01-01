import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type { SiteAutomations } from '@studio/providers';

const automationsKey = ( siteId: string ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'automations',
];

/**
 * What each live site does by itself, with the other sites of its network. Empty where the site doesn't
 * show the user any.
 */
export function useSiteAutomations( sites: SiteDetails[] ) {
	const connector = useConnector();
	const results = useQueries( {
		queries: sites.map( ( { id, liveRemote } ) => ( {
			queryKey: automationsKey( id ),
			queryFn: async () =>
				( await connector.runSitesAction( liveRemote!.provider, 'automations', {
					site: String( liveRemote!.site.id ),
				} ) ) as SiteAutomations[],
			enabled: !! liveRemote,
			staleTime: 60_000,
			refetchInterval: ( { state }: { state: { data?: SiteAutomations[] } } ) =>
				// A site with many always has some running, and lists them all each time.
				state.data?.some(
					( { automations } ) =>
						automations.length <= 50 && automations.some( ( { running } ) => running )
				)
					? 5_000
					: false,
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

/** What an automation asks each time, read when it's edited. Null when it asks several things in turn. */
export function useSiteAutomationMessage(
	{ id, liveRemote }: SiteDetails,
	input: { automation: string; on: string; step: string; of: string } | undefined
) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...automationsKey( id ), 'message', input ],
		queryFn: async () =>
			(
				( await connector.runSitesAction( liveRemote!.provider, 'automationMessage', {
					site: String( liveRemote!.site.id ),
					...input!,
				} ) ) as { message: string | null }
			 ).message,
		enabled: !! input,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
}

export function useChangeSiteAutomation( { id, liveRemote }: SiteDetails ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( input: {
			automation: string;
			on: string;
			change: 'pause' | 'resume' | 'delete' | 'run';
		} ) =>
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
			on: string;
			step?: string;
			of?: string;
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
