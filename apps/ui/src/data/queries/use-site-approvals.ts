import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteConversation, SiteDetails } from '@/data/core';
import type { SiteApproval } from '@studio/providers';

const REFRESH_MS = 30_000;

/** What bots in an open conversation on a live site wait for someone to approve. */
export function useSiteApprovals(
	site: SiteDetails | undefined,
	conversation: SiteConversation | undefined
) {
	const connector = useConnector();
	const remote = site?.liveRemote;
	const { data } = useQuery( {
		// Bots say what they ask for, so a new message is when to look.
		queryKey: [
			...SITE_CONVERSATIONS_QUERY_KEY,
			site?.id,
			'approvals',
			conversation?.id,
			conversation?.messages.length,
		],
		queryFn: async () =>
			( await connector.runSitesAction( remote!.provider, 'approvals', {
				site: String( remote!.site.id ),
				conversation: conversation!.id,
			} ) ) as SiteApproval[],
		enabled: !! remote && !! conversation,
		// A site that can't list them is asked again with the next message.
		refetchInterval: ( { state } ) => ( state.status === 'error' ? false : REFRESH_MS ),
		placeholderData: keepPreviousData,
		retry: false,
		meta: { persist: false },
	} );
	return data;
}

/** Approves or declines a request. The conversation then says who decided. */
export function useResolveSiteApproval(
	site: SiteDetails,
	{ onError }: { onError: ( error: Error ) => void }
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const remote = site.liveRemote!;
	return useMutation( {
		mutationFn: ( input: { approval: string; decision: 'accepted' | 'rejected' } ) =>
			connector.runSitesAction( remote.provider, 'resolveApproval', {
				site: String( remote.site.id ),
				...input,
			} ),
		onError,
		onSettled: () =>
			Promise.all(
				[ 'approvals', 'conversation' ].map( ( kind ) =>
					queryClient.invalidateQueries( {
						queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, kind ],
					} )
				)
			),
	} );
}
