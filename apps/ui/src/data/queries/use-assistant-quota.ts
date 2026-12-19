import { getAiCreditStatus } from '@studio/common/lib/studio-assistant-quota';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';

export const ASSISTANT_QUOTA_QUERY_KEY = [ 'assistant-quota' ] as const;

export const creditNoticeDismissalKey = ( userId?: number ) =>
	[ 'credit-notice-dismissed', userId ] as const;

export function useStudioAssistantQuota( {
	enabled = true,
	refetchOnMount,
	refetchOnWindowFocus,
}: { enabled?: boolean; refetchOnMount?: 'always'; refetchOnWindowFocus?: 'always' } = {} ) {
	const queryClient = useQueryClient();
	const connector = useConnector();
	const { data: authUser } = useAuthUser();
	const query = useQuery( {
		// Keyed by user id so an account switch never surfaces the previous
		// account's cached quota within the stale window.
		queryKey: [ ...ASSISTANT_QUOTA_QUERY_KEY, authUser?.id ],
		queryFn: async () => {
			const quota = await connector.getStudioAssistantQuota();
			const key = creditNoticeDismissalKey( authUser?.id );
			if (
				quota &&
				queryClient.getQueryData( key ) &&
				getAiCreditStatus( quota ).state === 'available'
			) {
				queryClient.setQueryData( key, false );
			}
			return quota;
		},
		enabled: enabled && !! authUser,
		// Quota moves slowly; avoid refetching on every panel mount and
		// window focus. Spending credits invalidates the query explicitly
		// (see use-agent-run), and surfaces where the user is actively
		// checking the balance opt into always refetching.
		staleTime: 5 * 60 * 1000,
		refetchOnMount,
		refetchOnWindowFocus,
		// Every chat view gates on this query's loading state while its composer
		// reads it too: a failed fetch refetched on each new mount would put the
		// query back to pending and swap the composer out again, forever.
		retryOnMount: false,
		meta: { persist: false },
	} );
	// The quota belongs to the signed-in WordPress.com account; hide any
	// cached value while signed out.
	return { ...query, data: authUser ? query.data : undefined };
}
