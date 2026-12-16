import { useEffect, useEffectEvent } from 'react';
import { useConnector } from '@/data/core';

// A connection the host opened stays open for 10 minutes without use: one request a minute per
// site, from whichever of its chats asks, keeps it ready without forking the CLI on every focus.
const CONNECT_EVERY_MS = 60_000;

// The progress entry a turn shows while it signs in to its live site.
export const CONNECTING_ENTRY_ID = 'site-connecting';

// Every chat on a live site shares one connection to its server, so this state is the site's, by
// `<provider>:<id>`.
const lastConnect = new Map< string, number >();

/**
 * Opens the connection to the live site a chat works on when the chat opens and when its window
 * comes back, so the next turn starts without signing in to the site's server.
 */
export function useConnectLiveSite( remoteSite: string | undefined, hasActiveRun: boolean ) {
	const connector = useConnector();
	const connect = useEffectEvent( () => {
		const connectLiveSite = connector.connectLiveSite;
		const now = Date.now();
		if (
			! remoteSite ||
			! connectLiveSite ||
			hasActiveRun ||
			document.visibilityState !== 'visible' ||
			now - ( lastConnect.get( remoteSite ) ?? -Infinity ) < CONNECT_EVERY_MS
		) {
			return;
		}
		lastConnect.set( remoteSite, now );
		void connectLiveSite( remoteSite ).catch( () => undefined );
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

export function resetLiveSiteConnectionsForTests(): void {
	lastConnect.clear();
}
