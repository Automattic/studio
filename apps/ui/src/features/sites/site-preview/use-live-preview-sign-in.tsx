import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';

const SIGNED_IN = 'signed-in';

/**
 * Where the host frames a live site, signs the preview in: the browser keeps that session for the
 * app's frames, so a hidden frame takes it and the preview's own, loaded again, follows. A site
 * that can't be signed in to shows as any visitor sees it.
 */
export function useLivePreviewSignIn( siteId: string, enabled: boolean ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const queryKey = [ 'live-preview-sign-in', siteId ];
	const active = enabled && !! connector.signInLivePreview;
	const signIn = useQuery( {
		queryKey,
		queryFn: () => connector.signInLivePreview!( siteId ),
		enabled: active,
		staleTime: Infinity,
		gcTime: Infinity,
		retry: false,
	} );
	const signingIn = active && ! signIn.isError && signIn.data !== null && signIn.data !== SIGNED_IN;
	const done = () => queryClient.setQueryData( queryKey, SIGNED_IN );
	return {
		signingIn,
		signedIn: signIn.data === SIGNED_IN,
		signInFrame:
			signingIn && signIn.data ? (
				<iframe hidden title="" src={ signIn.data } onLoad={ done } onError={ done } />
			) : null,
	};
}
