import { useSyncExternalStore } from 'react';

// The progress entry a turn shows while it signs in to its live site.
export const CONNECTING_ENTRY_ID = 'site-connecting';

// Live sites WordPress Studio is signing in to, by `<provider>:<id>`, with how many chats or turns
// are doing it, and the ones it has reached since the app opened.
const connecting = new Map< string, number >();
const connected = new Set< string >();
const listeners = new Set< () => void >();

function notify() {
	listeners.forEach( ( listener ) => listener() );
}

/** Marks a live site as connecting until the returned function runs. */
export function beginLiveSiteConnecting( remoteSite: string ): () => void {
	connecting.set( remoteSite, ( connecting.get( remoteSite ) ?? 0 ) + 1 );
	notify();
	let ended = false;
	return () => {
		if ( ended ) return;
		ended = true;
		const count = ( connecting.get( remoteSite ) ?? 1 ) - 1;
		if ( count > 0 ) connecting.set( remoteSite, count );
		else connecting.delete( remoteSite );
		notify();
	};
}

export function markLiveSiteConnected( remoteSite: string ) {
	connected.add( remoteSite );
}

/** Whether WordPress Studio has reached the live site since the app opened. */
export function hasLiveSiteConnected( remoteSite: string ): boolean {
	return connected.has( remoteSite );
}

export function useLiveSiteConnecting( remoteSite: string ): boolean {
	return useSyncExternalStore(
		( listener ) => {
			listeners.add( listener );
			return () => listeners.delete( listener );
		},
		() => connecting.has( remoteSite )
	);
}

export function resetLiveSiteConnectionsForTests(): void {
	connecting.clear();
	connected.clear();
	notify();
}
