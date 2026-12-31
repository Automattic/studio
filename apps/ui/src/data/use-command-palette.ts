import { useSyncExternalStore } from 'react';

type PaletteState = boolean | 'sites' | 'chats' | { sectionId: string };
let paletteOpen: PaletteState = false;
const listeners = new Set< () => void >();

function subscribe( listener: () => void ) {
	listeners.add( listener );
	return () => {
		listeners.delete( listener );
	};
}

export function setCommandPaletteOpen( next: PaletteState ) {
	if ( paletteOpen !== next ) {
		paletteOpen = next;
		listeners.forEach( ( listener ) => listener() );
	}
}

export function useCommandPaletteOpen() {
	return useSyncExternalStore(
		subscribe,
		() => paletteOpen,
		() => false
	);
}
