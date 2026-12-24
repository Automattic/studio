import { useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';

/** The bots of a chat on this computer, none while they load. */
export function useOrganizationBots( { enabled }: { enabled: boolean } ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ 'organization-bots' ],
		queryFn: () => connector.getOrganizationBots(),
		enabled,
		staleTime: 60_000,
		// Kept across a restart, a list from before a bot was added would hide it.
		meta: { persist: false },
	} ).data;
}
