import { notifyManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

export function isSiteMutating(
	queryClient: QueryClient,
	mutationKey: readonly string[],
	siteId: string | undefined
): boolean {
	return (
		queryClient.isMutating( {
			mutationKey,
			predicate: ( mutation ) => mutation.state.variables === siteId,
		} ) > 0
	);
}

// Every idle useMutation observer can update its options on each render. Share one
// subscription per client so those events don't fan out to every site in the sidebar.
const subscriptions = new WeakMap<
	QueryClient,
	{ listeners: Set< () => void >; unsubscribe: () => void }
>();

function subscribe( client: QueryClient, listener: () => void ) {
	let subscription = subscriptions.get( client );
	if ( ! subscription ) {
		const listeners = new Set< () => void >();
		const unsubscribe = client.getMutationCache().subscribe( ( event ) => {
			if ( event.mutation ) {
				notifyManager.schedule( () => listeners.forEach( ( notify ) => notify() ) );
			}
		} );
		subscription = { listeners, unsubscribe };
		subscriptions.set( client, subscription );
	}
	subscription.listeners.add( listener );
	return () => {
		subscription.listeners.delete( listener );
		if ( ! subscription.listeners.size ) {
			subscription.unsubscribe();
			subscriptions.delete( client );
		}
	};
}

export function useIsSiteMutating(
	siteId: string | undefined,
	mutationKey: readonly string[]
): boolean {
	const client = useQueryClient();
	const listen = useCallback(
		( listener: () => void ) => subscribe( client, listener ),
		[ client ]
	);
	const pending = () => isSiteMutating( client, mutationKey, siteId );
	return useSyncExternalStore( listen, pending, pending );
}
