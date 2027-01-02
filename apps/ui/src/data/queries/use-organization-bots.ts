import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector, type AutomationChange, type BotChange } from '@/data/core';
import { ACCOUNT_SITES_QUERY_KEY, SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';

const ORGANIZATION_BOTS_QUERY_KEY = [ 'organization-bots' ];
export const AUTOMATIONS_QUERY_KEY = [ 'organization-automations' ];

/** The bots of the chats on this computer. */
export function useOrganizationBots( { enabled }: { enabled: boolean } ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: ORGANIZATION_BOTS_QUERY_KEY,
		queryFn: () => connector.getOrganizationBots(),
		enabled,
		staleTime: 60_000,
		// Kept across a restart, a list from before a bot was added would hide it.
		meta: { persist: false },
	} );
}

/**
 * Adds, changes, deletes or moves a bot. The first time, setting the bots up takes about a minute. The
 * composer can mention a new one right after.
 */
export function useUpdateOrganizationBots( {
	onError,
}: { onError?: ( error: Error ) => void } = {} ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationKey: ORGANIZATION_BOTS_QUERY_KEY,
		mutationFn: ( change: BotChange | { remove: string } | { move: string; site: string } ) => {
			if ( 'remove' in change ) return connector.deleteOrganizationBot( change.remove );
			if ( 'move' in change ) return connector.moveOrganizationBot( change.move, change.site );
			return connector.saveOrganizationBot( change );
		},
		onError,
		onSuccess: ( bots, change ) => {
			if ( 'move' in change ) {
				void queryClient.invalidateQueries( { queryKey: ACCOUNT_SITES_QUERY_KEY } );
				void queryClient.invalidateQueries( { queryKey: SITE_CONVERSATIONS_QUERY_KEY } );
			}
			queryClient.setQueryData( ORGANIZATION_BOTS_QUERY_KEY, bots );
			void queryClient.invalidateQueries( { queryKey: [ 'organization-chat-members' ] } );
			// The automations of a bot that's gone stop.
			void queryClient.invalidateQueries( { queryKey: AUTOMATIONS_QUERY_KEY } );
		},
	} );
}

/** Whether a bot is being added, changed, deleted or moved, also from a dialog that was closed. */
export const useIsUpdatingOrganizationBots = () =>
	useIsMutating( { mutationKey: ORGANIZATION_BOTS_QUERY_KEY } ) > 0;

/** What the bots do on a schedule. */
export function useAutomations() {
	const connector = useConnector();
	return useQuery( {
		queryKey: AUTOMATIONS_QUERY_KEY,
		queryFn: () => connector.getOrganizationAutomations(),
		// One can run, or be changed in a chat, while they show.
		refetchInterval: 30_000,
		meta: { persist: false },
	} );
}

export function useChangeAutomation() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( change: AutomationChange ) => connector.changeOrganizationAutomation( change ),
		onSuccess: ( automations ) => queryClient.setQueryData( AUTOMATIONS_QUERY_KEY, automations ),
	} );
}
