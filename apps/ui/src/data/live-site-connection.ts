import { useSyncExternalStore } from 'react';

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

/** Marks a live site as being checked, before it was first reached, until the function runs. */
export function beginLiveSiteCheck( remoteSite: string ): () => void {
	return begin( checking, remoteSite );
}

export function markLiveSiteConnected( remoteSite: string ) {
	connected.add( remoteSite );
}

/** Whether WordPress Studio has reached the live site since the app opened. */
export function hasLiveSiteConnected( remoteSite: string ): boolean {
	return connected.has( remoteSite );
}

/**
 * Claims the site's next connection check, for whichever chat on it asks first: none more often
 * than every `everyMs`.
 */
export function claimLiveSiteConnect( remoteSite: string, everyMs: number ): boolean {
	const now = Date.now();
	if ( now - ( lastConnect.get( remoteSite ) ?? -Infinity ) < everyMs ) {
		return false;
	}
	lastConnect.set( remoteSite, now );
	return true;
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
