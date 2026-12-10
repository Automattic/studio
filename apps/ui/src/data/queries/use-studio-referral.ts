import { useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';

export function useStudioReferral( { enabled = true }: { enabled?: boolean } = {} ) {
	const connector = useConnector();
	const { data: authUser } = useAuthUser();
	const getStudioReferral = connector.getStudioReferral;
	return useQuery( {
		// Keyed by user id so an account switch never shows the previous account's link.
		queryKey: [ 'studio-referral', authUser?.id ],
		queryFn: () => getStudioReferral!(),
		enabled: enabled && !! authUser && !! getStudioReferral,
		// The counts only change when a friend joins or a reward lands, so refetch each time the
		// dialog opens rather than on focus.
		refetchOnMount: 'always',
		refetchOnWindowFocus: false,
		meta: { persist: false },
	} );
}
