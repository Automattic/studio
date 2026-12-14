import { useEffectEvent, useLayoutEffect, useSyncExternalStore } from 'react';
import { useConnector } from '@/data/core';

// A connection the host opened stays open for 10 minutes without use: one request a minute per
// site, from whichever of its chats asks, keeps it ready without forking the CLI on every focus.
const CONNECT_EVERY_MS = 60_000;

// The progress entry a turn shows while it signs in to its live site.
export const CONNECTING_ENTRY_ID = 'site-connecting';

// Every chat on a live site shares one connection to its server, so this state is the site's, by
// `<provider>:<id>`: how many chats or turns are signing in to it, how many are checking it before
// it was first reached, and whether it has been reached since the app opened.
const signingIn = new Map< string, number >();
const checking = new Map< string, number >();
const connected = new Set< string >();
const lastConnect = new Map< string, number >();
const listeners = new Set< () => void >();

function notify() {
	listeners.forEach( ( listener ) => listener() );
}

function begin( counts: Map< string, number >, remoteSite: string ): () => void {
	counts.set( remoteSite, ( counts.get( remoteSite ) ?? 0 ) + 1 );
	notify();
	let ended = false;
	return () => {
		if ( ended ) return;
		ended = true;
		const count = ( counts.get( remoteSite ) ?? 1 ) - 1;
		if ( count > 0 ) counts.set( remoteSite, count );
		else counts.delete( remoteSite );
		notify();
	};
}

/** Marks a live site as signing in until the returned function runs. */
export function beginLiveSiteConnecting( remoteSite: string ): () => void {
	return begin( signingIn, remoteSite );
}

/**
 * Opens the connection to the live site a chat works on when the chat opens and when its window
 * comes back, so the next turn starts without signing in to the site's server. Every chat on the
 * site shares the connection.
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
		// Until it has reached the site once, the Live button says connecting from the start rather
		// than turning from Live to Connecting and back.
		const endCheck = connected.has( remoteSite ) ? undefined : begin( checking, remoteSite );
		let endSignIn: ( () => void ) | undefined;
		const stopListening = connector.onLiveSiteConnecting?.( ( site ) => {
			if ( site === remoteSite ) endSignIn ??= begin( signingIn, remoteSite );
		} );
		void connectLiveSite( remoteSite )
			.then( ( reached ) => reached && connected.add( remoteSite ) )
			.catch( () => undefined )
			.finally( () => {
				stopListening?.();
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

function subscribe( listener: () => void ): () => void {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

function useStoreValue< T >( read: () => T ): T {
	return useSyncExternalStore( subscribe, read );
}

/** Whether WordPress Studio is signing in to the live site's server. */
export function useLiveSiteSigningIn( remoteSite: string | undefined ): boolean {
	return useStoreValue( () => !! remoteSite && signingIn.has( remoteSite ) );
}

/** Whether the live site's Live button says connecting: signing in, or not yet reached. */
export function useLiveSiteConnecting( remoteSite: string ): boolean {
	return useStoreValue( () => signingIn.has( remoteSite ) || checking.has( remoteSite ) );
}

export function resetLiveSiteConnectionsForTests(): void {
	signingIn.clear();
	checking.clear();
	connected.clear();
	lastConnect.clear();
	notify();
}
