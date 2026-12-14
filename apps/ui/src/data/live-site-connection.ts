import { useSyncExternalStore } from 'react';

// The progress entry a turn shows while it signs in to its live site.
export const CONNECTING_ENTRY_ID = 'site-connecting';

// Live sites WordPress Studio is signing in to, by `<provider>:<id>`, with how many chats or turns
// are doing it.
const connecting = new Map< string, number >();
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

export function useLiveSiteConnecting( remoteSite: string ): boolean {
	return useSyncExternalStore(
		( listener ) => {
			listeners.add( listener );
			return () => listeners.delete( listener );
		},
		() => connecting.has( remoteSite )
	);
}
