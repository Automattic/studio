import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector, type BotChange } from '@/data/core';

const ORGANIZATION_BOTS_QUERY_KEY = [ 'organization-bots' ];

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
 * Adds, changes or deletes a bot. The first time, setting the bots up takes about a minute. The
 * composer can mention a new one right after.
 */
export function useUpdateOrganizationBots( {
	onError,
}: { onError?: ( error: Error ) => void } = {} ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationKey: ORGANIZATION_BOTS_QUERY_KEY,
		mutationFn: ( change: BotChange | { remove: string } ) =>
			'remove' in change
				? connector.deleteOrganizationBot( change.remove )
				: connector.saveOrganizationBot( change ),
		onError,
		onSuccess: ( bots ) => queryClient.setQueryData( ORGANIZATION_BOTS_QUERY_KEY, bots ),
	} );
}

/** Whether a bot is being added, changed or deleted, also from a dialog that was closed. */
export const useIsUpdatingOrganizationBots = () =>
	useIsMutating( { mutationKey: ORGANIZATION_BOTS_QUERY_KEY } ) > 0;
