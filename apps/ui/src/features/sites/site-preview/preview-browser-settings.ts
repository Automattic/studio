import { useSyncExternalStore } from 'react';
import { createStoredMap, createStoredValue } from '@/lib/stored-map';
import type { PreviewColorScheme } from './preview-surface/webview';

const STORAGE_KEY = 'studio-preview-appearance';
export const PREVIEW_HISTORY_CLEARED_EVENT = 'studio-preview-history-cleared';
const storedColorScheme = createStoredValue< PreviewColorScheme >( STORAGE_KEY );
// Each site's recent preview locations, by site id.
export const recentPreviewLocations = createStoredMap< unknown >(
	'studio-preview-recent-locations:'
);

function readColorScheme(): PreviewColorScheme {
	const saved = storedColorScheme.get();
	return saved === 'light' || saved === 'dark' ? saved : 'system';
}

const listeners = new Set< () => void >();
let colorScheme = readColorScheme();

export function setPreviewColorScheme( value: PreviewColorScheme ) {
	colorScheme = value;
	storedColorScheme.set( value );
	listeners.forEach( ( listener ) => listener() );
}

export function usePreviewColorScheme() {
	return useSyncExternalStore(
		( listener ) => {
			listeners.add( listener );
			const handleStorage = ( event: StorageEvent ) => {
				if ( event.key === STORAGE_KEY ) {
					colorScheme = readColorScheme();
					listener();
				}
			};
			window.addEventListener( 'storage', handleStorage );
			return () => {
				listeners.delete( listener );
				window.removeEventListener( 'storage', handleStorage );
			};
		},
		() => colorScheme
	);
}

export function clearPreviewRecentLocations() {
	recentPreviewLocations.clear();
	window.dispatchEvent( new Event( PREVIEW_HISTORY_CLEARED_EVENT ) );
}
