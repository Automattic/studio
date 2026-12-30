import { useIsMutating, useMutationState } from '@tanstack/react-query';
import type { SiteDetails } from '@/data/core';
import type { QueryClient } from '@tanstack/react-query';

// Defined here because `use-sites`, which exports it, imports this module.
export const SITES_QUERY_KEY = [ 'sites' ] as const;

export const RESTART_SITE_MUTATION_KEY = [ 'restartSite' ] as const;

// An operation that stopped the site and starts it again when done, such as an import, a pull,
// a checkpoint restore or a settings change, whichever app or agent started it.
const restartsInOperation = ( site: SiteDetails | undefined ) => !! site?.operation?.restarting;

/** Whether the site's server is down only until this window or an operation starts it again. */
export function isSiteRestarting( queryClient: QueryClient | undefined, siteId: string ) {
	return (
		( queryClient?.isMutating( {
			mutationKey: RESTART_SITE_MUTATION_KEY,
			predicate: ( mutation ) => mutation.state.variables === siteId,
		} ) ?? 0 ) > 0 ||
		restartsInOperation(
			queryClient
				?.getQueryData< SiteDetails[] >( SITES_QUERY_KEY )
				?.find( ( site ) => site.id === siteId )
		)
	);
}

export function useIsSiteRestarting( site: SiteDetails | undefined ) {
	const byThisWindow =
		useIsMutating( {
			mutationKey: RESTART_SITE_MUTATION_KEY,
			predicate: ( mutation ) => mutation.state.variables === site?.id,
		} ) > 0;
	return byThisWindow || restartsInOperation( site );
}

export function getSiteRestartId( queryClient: QueryClient, siteId: string ) {
	const mutations = queryClient.getMutationCache().findAll( {
		mutationKey: RESTART_SITE_MUTATION_KEY,
		predicate: ( mutation ) => mutation.state.variables === siteId,
	} );
	return mutations[ mutations.length - 1 ]?.mutationId;
}

export function useSiteRestartStates() {
	return useMutationState( {
		filters: { mutationKey: RESTART_SITE_MUTATION_KEY },
		select: ( mutation ) => ( { id: mutation.mutationId, status: mutation.state.status } ),
	} );
}
