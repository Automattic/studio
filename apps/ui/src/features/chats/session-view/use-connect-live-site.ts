import { useEffect, useEffectEvent, useRef } from 'react';
import { useConnector } from '@/data/core';

// A connection the host opened stays open for 10 minutes without use: one request a minute keeps
// it ready without forking the CLI on every focus.
const CONNECT_EVERY_MS = 60_000;

// Opens the connection to the live site a chat works on when the chat opens and when its window
// comes back, so the next turn starts without signing in to the site's server.
export function useConnectLiveSite( remoteSite: string | undefined, hasActiveRun: boolean ) {
	const connector = useConnector();
	const lastConnect = useRef( new Map< string, number >() );
	const connect = useEffectEvent( () => {
		if (
			! remoteSite ||
			! connector.connectLiveSite ||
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
		connector.connectLiveSite( remoteSite );
	} );

	useEffect( () => {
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
