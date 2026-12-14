import { useEffectEvent, useLayoutEffect } from 'react';
import { useConnector } from '@/data/core';
import {
	beginLiveSiteCheck,
	beginLiveSiteConnecting,
	claimLiveSiteConnect,
	hasLiveSiteConnected,
	markLiveSiteConnected,
} from '@/data/live-site-connection';

// A connection the host opened stays open for 10 minutes without use: one request a minute per
// site, from whichever of its chats asks, keeps it ready without forking the CLI on every focus.
const CONNECT_EVERY_MS = 60_000;

/**
 * Opens the connection to the live site a chat works on when the chat opens and when its window
 * comes back, so the next turn starts without signing in to the site's server. Every chat on the
 * site shares the connection.
 */
export function useConnectLiveSite( remoteSite: string | undefined, hasActiveRun: boolean ) {
	const connector = useConnector();
	const connect = useEffectEvent( () => {
		const connectLiveSite = connector.connectLiveSite;
		if (
			! remoteSite ||
			! connectLiveSite ||
			hasActiveRun ||
			document.visibilityState !== 'visible' ||
			! claimLiveSiteConnect( remoteSite, CONNECT_EVERY_MS )
		) {
			return;
		}
		// Until it has reached the site once, the Live button says connecting from the start rather
		// than turning from Live to Connecting and back.
		const endCheck = hasLiveSiteConnected( remoteSite )
			? undefined
			: beginLiveSiteCheck( remoteSite );
		let endSignIn: ( () => void ) | undefined;
		void connectLiveSite( remoteSite, () => {
			endSignIn ??= beginLiveSiteConnecting( remoteSite );
		} )
			.then( ( reached ) => {
				if ( reached ) markLiveSiteConnected( remoteSite );
			} )
			.catch( () => undefined )
			.finally( () => {
				endCheck?.();
				endSignIn?.();
			} );
	} );

	// Before paint, so the Live button never shows Live first.
	useLayoutEffect( () => {
		if ( ! remoteSite ) {
			return;
		}
		const onView = () => connect();
		onView();
		window.addEventListener( 'focus', onView );
		document.addEventListener( 'visibilitychange', onView );
		return () => {
			window.removeEventListener( 'focus', onView );
			document.removeEventListener( 'visibilitychange', onView );
		};
	}, [ remoteSite ] );
}
