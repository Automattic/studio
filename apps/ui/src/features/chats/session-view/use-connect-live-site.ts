import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	beginLiveSiteConnecting,
	hasLiveSiteConnected,
	markLiveSiteConnected,
} from '@/data/live-site-connection';

// A connection the host opened stays open for 10 minutes without use: one request a minute keeps
// it ready without forking the CLI on every focus.
const CONNECT_EVERY_MS = 60_000;

/**
 * Opens the connection to the live site a chat works on when the chat opens and when its window
 * comes back, so the next turn starts without signing in to the site's server. Returns whether it
 * is signing in now.
 */
export function useConnectLiveSite( remoteSite: string | undefined, hasActiveRun: boolean ) {
	const connector = useConnector();
	const lastConnect = useRef( new Map< string, number >() );
	const [ connecting, setConnecting ] = useState< string >();
	const connect = useEffectEvent( () => {
		const connectLiveSite = connector.connectLiveSite;
		if (
			! remoteSite ||
			! connectLiveSite ||
			hasActiveRun ||
			document.visibilityState !== 'visible'
		) {
			return;
		}
		const now = Date.now();
		if ( now - ( lastConnect.current.get( remoteSite ) ?? -Infinity ) < CONNECT_EVERY_MS ) {
			return;
		}
		lastConnect.current.set( remoteSite, now );
		// Until it has reached the site once, the Live button says connecting from the start rather
		// than turning from Live to Connecting and back.
		const checking = hasLiveSiteConnected( remoteSite )
			? undefined
			: beginLiveSiteConnecting( remoteSite );
		let end: ( () => void ) | undefined;
		void connectLiveSite( remoteSite, () => {
			end ??= beginLiveSiteConnecting( remoteSite );
			setConnecting( remoteSite );
		} )
			.then( ( reached ) => {
				if ( reached ) markLiveSiteConnected( remoteSite );
			} )
			.catch( () => undefined )
			.finally( () => {
				checking?.();
				end?.();
				setConnecting( ( current ) => ( current === remoteSite ? undefined : current ) );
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

	return !! remoteSite && connecting === remoteSite;
}
