import { useQuery } from '@tanstack/react-query';
import { useConnector, type Connector } from '@/data/core';

export const USER_PREFERENCES_QUERY_KEY = [ 'user-preferences' ] as const;

// No staleTime override: preferences can change outside this renderer (the
// Desktop app and `studio ui` share the same config), so the persisted cache paints instantly
// and a mount/focus refetch reconciles it. Settings save on change, so a
// background refetch can't wipe in-progress edits.
export function userPreferencesQuery( connector: Connector ) {
	return {
		queryKey: USER_PREFERENCES_QUERY_KEY,
		queryFn: () => connector.getUserPreferences(),
	};
}

export function useUserPreferences() {
	return useQuery( userPreferencesQuery( useConnector() ) );
}
