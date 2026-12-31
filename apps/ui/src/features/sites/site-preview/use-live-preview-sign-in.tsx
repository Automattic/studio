import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { isElectron, PREVIEW_PARTITION } from './preview-surface/webview';
import { useConnector, type SiteDetails } from '@/data/core';

const SIGNED_IN = 'signed-in';

const signInKey = ( siteId: string ) => [ 'live-preview-session', siteId ];

/**
 * Signs a live site's preview in. The browser keeps a frame's session for the app's frames, so a
 * hidden frame takes it and the preview's own, loaded again, follows; the Desktop app's webview
 * shows the site itself, so a hidden webview in the preview's session does the same. A site that
 * can't be signed in to shows as any visitor sees it.
 */
export function useLivePreviewSignIn( site: SiteDetails, enabled: boolean ) {
	const siteId = site.id;
	const connector = useConnector();
	const session = useQuery( {
		queryKey: [ 'live-preview-partition', siteId ],
		queryFn: () => connector.openLivePreview!( siteId ),
		enabled: enabled && site.liveRemote?.provider === 'ssh' && !! connector.openLivePreview,
		staleTime: Infinity,
		gcTime: Infinity,
		retry: false,
		// The way to the site closes with the app.
		meta: { persist: false },
	} );
	const opening = session.isLoading;
	const partition = session.data ?? PREVIEW_PARTITION;
	const queryClient = useQueryClient();
	const queryKey = signInKey( siteId );
	const signIn = useQuery( {
		queryKey,
		queryFn: () => connector.signInLivePreview( siteId ),
		enabled: enabled && ! opening,
		staleTime: Infinity,
		gcTime: Infinity,
		retry: false,
		// Once per app run: the address works once, and each sign-in updates the site's plugin.
		meta: { persist: false },
	} );
	const signingIn =
		enabled && ! signIn.isError && signIn.data !== null && signIn.data !== SIGNED_IN;
	const done = useCallback(
		() => queryClient.setQueryData( signInKey( siteId ), SIGNED_IN ),
		[ queryClient, siteId ]
	);
	const src = signingIn ? signIn.data : undefined;
	return {
		opening,
		partition,
		signingIn,
		signedIn: signIn.data === SIGNED_IN,
		signInFrame: ! src ? null : isElectron() ? (
			<SignInWebview src={ src } partition={ partition } onDone={ done } />
		) : (
			<iframe hidden title="" src={ src } onLoad={ done } onError={ done } />
		),
	};
}

/** Whether a live site's preview signs in, as far as is known: one that hasn't tried yet may. */
export function useLivePreviewCanSignIn( siteId: string ) {
	const { data, isError } = useQuery( { queryKey: signInKey( siteId ), queryFn: skipToken } );
	return data !== null && ! isError;
}

function SignInWebview( {
	src,
	partition,
	onDone,
}: {
	src: string;
	partition: string;
	onDone: () => void;
} ) {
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
	return <webview ref={ ref } hidden src={ src } partition={ partition } />;
}
