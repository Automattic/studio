import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import type { ReactNode } from 'react';

const SIGNED_IN = 'signed-in';

/**
 * Where the host frames a live site, signs the preview in before showing it: the browser keeps
 * that session for the app's frames, so a hidden frame takes it and the preview's own follows.
 * A site that can't be signed in to shows as any visitor sees it.
 */
export function LivePreviewGate( {
	siteId,
	live,
	children,
}: {
	siteId: string;
	live: boolean;
	children: ReactNode;
} ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const queryKey = [ 'live-preview-sign-in', siteId ];
	const enabled = live && !! connector.signInLivePreview;
	const signIn = useQuery( {
		queryKey,
		queryFn: () => connector.signInLivePreview!( siteId ),
		enabled,
		staleTime: Infinity,
		gcTime: Infinity,
		retry: false,
	} );
	if ( ! enabled || signIn.isError || signIn.data === null || signIn.data === SIGNED_IN ) {
		return children;
	}
	const done = () => queryClient.setQueryData( queryKey, SIGNED_IN );
	return signIn.data ? (
		<iframe hidden title="" src={ signIn.data } onLoad={ done } onError={ done } />
	) : null;
}
