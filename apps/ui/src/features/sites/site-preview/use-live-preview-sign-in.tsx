import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { isElectron, PREVIEW_PARTITION } from './preview-surface/webview';
import { useConnector } from '@/data/core';

const SIGNED_IN = 'signed-in';

const signInKey = ( siteId: string ) => [ 'live-preview-session', siteId ];

/**
 * Signs a live site's preview in. The browser keeps a frame's session for the app's frames, so a
 * hidden frame takes it and the preview's own, loaded again, follows; the Desktop app's webview
 * shows the site itself, so a hidden webview in the preview's session does the same. A site that
 * can't be signed in to shows as any visitor sees it.
 */
export function useLivePreviewSignIn( siteId: string, enabled: boolean ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const queryKey = signInKey( siteId );
	const active = enabled && !! connector.signInLivePreview;
	const signIn = useQuery( {
		queryKey,
		queryFn: () => connector.signInLivePreview!( siteId ),
		enabled: active,
		staleTime: Infinity,
		gcTime: Infinity,
		retry: false,
		// Once per app run: the address works once, and each sign-in updates the site's plugin.
		meta: { persist: false },
	} );
	const signingIn = active && ! signIn.isError && signIn.data !== null && signIn.data !== SIGNED_IN;
	const done = useCallback(
		() => queryClient.setQueryData( signInKey( siteId ), SIGNED_IN ),
		[ queryClient, siteId ]
	);
	const src = signingIn ? signIn.data : undefined;
	return {
		signingIn,
		signedIn: signIn.data === SIGNED_IN,
		signInFrame: ! src ? null : isElectron() ? (
			<SignInWebview src={ src } onDone={ done } />
		) : (
			<iframe hidden title="" src={ src } onLoad={ done } onError={ done } />
		),
	};
}

/** Whether a live site's preview signs in, as far as is known: one that hasn't tried yet may. */
export function useLivePreviewCanSignIn( siteId: string ) {
	const connector = useConnector();
	const { data, isError } = useQuery( { queryKey: signInKey( siteId ), queryFn: skipToken } );
	return !! connector.signInLivePreview && data !== null && ! isError;
}

function SignInWebview( { src, onDone }: { src: string; onDone: () => void } ) {
	const ref = useRef< HTMLElement >( null );
	useEffect( () => {
		const webview = ref.current;
		webview?.addEventListener( 'did-stop-loading', onDone );
		webview?.addEventListener( 'did-fail-load', onDone );
		return () => {
			webview?.removeEventListener( 'did-stop-loading', onDone );
			webview?.removeEventListener( 'did-fail-load', onDone );
		};
	}, [ onDone ] );
	return <webview ref={ ref } hidden src={ src } partition={ PREVIEW_PARTITION } />;
}
