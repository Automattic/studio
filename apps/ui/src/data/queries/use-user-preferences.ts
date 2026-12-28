import { notifyManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MutationKey, QueryClient } from '@tanstack/react-query';
import { fetchSites, SITES_QUERY_KEY } from './use-sites';
import { USAGE_NOTICE_QUERY_KEY } from './use-usage-notice';
import { useConnector } from '@/data/core';
import { SITE_AGENTS_QUERY_KEY } from '@/data/queries/use-site-agents';
import { ACCOUNT_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import type {
	Connector,
	PreferenceChangeSource,
	UserPreferences,
	WritableUserPreferences,
} from '@/data/core';

export function pinnedModelEffort(
	preferences: UserPreferences | undefined,
	provider: string,
	model: string
) {
	const key = provider + ':' + model;
	return preferences?.pinnedModels?.includes( key )
		? preferences.pinnedModelEfforts?.[ key ]
		: undefined;
}

export const USER_PREFERENCES_QUERY_KEY = [ 'user-preferences' ] as const;
const SIDEBAR_SITE_ORDER_REFRESH_KEY = [ 'sidebar-site-order-refresh' ] as const;
const sidebarSiteOrderRefreshes = new WeakMap< QueryClient, Promise< void > >();

function refreshSidebarSiteOrder( queryClient: QueryClient, connector: Connector ) {
	const refresh: Promise< void > = Promise.all( [
		queryClient.cancelQueries( { queryKey: SIDEBAR_SITE_ORDER_REFRESH_KEY } ),
		queryClient.cancelQueries( { queryKey: SITES_QUERY_KEY } ),
	] ).then( async () => {
		const snapshot = await queryClient
			.fetchQuery( {
				queryKey: SIDEBAR_SITE_ORDER_REFRESH_KEY,
				gcTime: 0,
				staleTime: 0,
				meta: { persist: false },
				queryFn: ( { signal } ) => {
					signal.throwIfAborted();
					return Promise.all( [
						connector.getUserPreferences(),
						fetchSites( connector, queryClient ),
					] );
				},
			} )
			.catch( () => undefined );

		// Every saved drop waits for the refresh that will publish its membership.
		const latest = sidebarSiteOrderRefreshes.get( queryClient );
		if ( latest !== refresh ) return latest;
		if ( ! snapshot ) {
			await Promise.all( [
				queryClient.invalidateQueries( {
					queryKey: USER_PREFERENCES_QUERY_KEY,
					refetchType: 'none',
				} ),
				queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY, refetchType: 'none' } ),
			] );
			return;
		}

		const [ preferences, sites ] = snapshot;
		// Section membership and site ranks must reach the sidebar in the same render.
		notifyManager.batch( () => {
			queryClient.setQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY, ( current ) => ( {
				...( current ?? preferences ),
				sidebarSections: preferences.sidebarSections,
				sidebarPins: preferences.sidebarPins,
				sidebarSiteSort: preferences.sidebarSiteSort,
				sidebarSiteOrder: preferences.sidebarSiteOrder,
			} ) );
			queryClient.setQueryData( SITES_QUERY_KEY, sites );
		} );
	} );
	sidebarSiteOrderRefreshes.set( queryClient, refresh );
	return refresh;
}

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

type PreferencesPatch = Partial< WritableUserPreferences > & { source?: PreferenceChangeSource };

export function useSaveUserPreferences( mutationKey?: MutationKey ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationKey,
		// The connector passes the surface separately from the preference values.
		mutationFn: ( { source, ...partial }: PreferencesPatch ) =>
			connector.setUserPreferences( partial, source ).then( () => partial ),
		// Applied before the write, so an older save landing can't undo a newer
		// one (a slider stepped from the keyboard). The CLI toggle waits for its
		// real state instead (see below).
		onMutate: async ( { source: _source, ...partial }: PreferencesPatch ) => {
			// Cancelled first: a fetch still in flight would revert or overwrite
			// the patch when it settles.
			await queryClient.cancelQueries( { queryKey: USER_PREFERENCES_QUERY_KEY } );
			const previous = queryClient.getQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY );
			if (
				! previous ||
				'studioCliInstalled' in partial ||
				'hideFrontendAdminBar' in partial ||
				'sidebarSectionChange' in partial ||
				'pinnedModelChange' in partial ||
				'pinnedEffortChange' in partial ||
				'experimentalFeatureChange' in partial ||
				'sidebarSiteNameChange' in partial ||
				'sidebarPinToAdd' in partial
			) {
				return undefined;
			}
			queryClient.setQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY, {
				...previous,
				...partial,
			} );
			return { previous };
		},
		onError: ( _error, { source: _source, ...partial }, context ) => {
			if ( ! context ) {
				return;
			}
			const restored = Object.fromEntries(
				Object.keys( partial ).map( ( key ) => [
					key,
					context.previous[ key as keyof UserPreferences ],
				] )
			);
			queryClient.setQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY, ( current ) =>
				current ? { ...current, ...restored } : current
			);
		},
		onSuccess: async ( partial, _variables, context ) => {
			// A fetch that started during the save may have read the preferences
			// before it landed; cancel it so its result can't overwrite the save.
			await queryClient.cancelQueries( { queryKey: USER_PREFERENCES_QUERY_KEY } );
			// The Jetpack Backup pull needs a plan, so the pull engine changes which sites are listed.
			if ( partial.experimentalFeatureChange?.id === 'reprintPull' ) {
				void queryClient.invalidateQueries( { queryKey: ACCOUNT_SITES_QUERY_KEY } );
			}
			// Studio only tells a chat's runs which bots a local site has when it reads them in multiplayer
			// mode, and only then lists the sites the user reaches through channels or bots.
			if ( partial.experimentalFeatureChange?.id === 'multiplayer' ) {
				void queryClient.invalidateQueries( { queryKey: ACCOUNT_SITES_QUERY_KEY } );
				void queryClient.invalidateQueries( { queryKey: SITE_AGENTS_QUERY_KEY } );
			}
			if ( 'analyticsEnabled' in partial ) {
				void queryClient.invalidateQueries( { queryKey: USAGE_NOTICE_QUERY_KEY } );
			}
			// Moving between the two checkpoint panels can read the old value while a save is pending.
			if ( 'checkpointsEnabled' in partial ) {
				return queryClient.invalidateQueries( { queryKey: USER_PREFERENCES_QUERY_KEY } );
			}
			// Reload settings whose committed values are computed by the host.
			if ( partial.sidebarSectionChange?.type === 'reorderSite' ) {
				return refreshSidebarSiteOrder( queryClient, connector );
			}
			if (
				'hideFrontendAdminBar' in partial ||
				'sidebarSectionChange' in partial ||
				'pinnedModelChange' in partial ||
				'pinnedEffortChange' in partial ||
				'experimentalFeatureChange' in partial ||
				'sidebarSiteNameChange' in partial ||
				'sidebarPinToAdd' in partial
			) {
				return queryClient.invalidateQueries( { queryKey: USER_PREFERENCES_QUERY_KEY } );
			}
			if ( context ) {
				return;
			}
			// Main-process save handlers don't transform the input, so we merge
			// the submitted partial directly into the cache instead of refetching
			// every field.
			const prev = queryClient.getQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY );
			if ( prev ) {
				queryClient.setQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY, {
					...prev,
					...partial,
				} );
			}
			// Refetch when there was nothing to merge into, and for the CLI toggle:
			// install/uninstall can be declined or fail behind a native
			// main-process dialog while the IPC call still resolves. Returning the
			// promise keeps the mutation pending until the real state lands.
			if ( ! prev || 'studioCliInstalled' in partial ) {
				return queryClient.invalidateQueries( { queryKey: USER_PREFERENCES_QUERY_KEY } );
			}
		},
	} );
}
