import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import type { SiteDetails } from '@/data/core';

const CHECKPOINTS_QUERY_KEY = [ 'checkpoints' ] as const;
const CHECKPOINT_STORAGE_QUERY_KEY = [ 'checkpoint-storage' ] as const;

/** The site's checkpoints, newest first. */
export function useCheckpoints( siteId: string | undefined ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...CHECKPOINTS_QUERY_KEY, siteId ],
		queryFn: () => connector.getCheckpoints( siteId! ),
		enabled: !! siteId && !! connector.capabilities.checkpoints,
	} );
}

/** The bytes every site's checkpoints use together. */
export function useCheckpointStorage() {
	const connector = useConnector();
	return useQuery( {
		queryKey: CHECKPOINT_STORAGE_QUERY_KEY,
		queryFn: () => connector.getCheckpointStorage(),
		enabled: !! connector.capabilities.checkpoints,
	} );
}

// Every change to a site's checkpoints changes what they use together.
function useRefreshCheckpoints() {
	const queryClient = useQueryClient();
	return () =>
		Promise.all( [
			queryClient.invalidateQueries( { queryKey: CHECKPOINTS_QUERY_KEY } ),
			queryClient.invalidateQueries( { queryKey: CHECKPOINT_STORAGE_QUERY_KEY } ),
		] );
}

export function useCreateCheckpoint( siteId: string ) {
	const connector = useConnector();
	const refresh = useRefreshCheckpoints();
	return useMutation( {
		mutationFn: ( name?: string ) => connector.createCheckpoint( siteId, name ),
		onSuccess: () => {
			toast.success( __( 'Checkpoint saved' ) );
			return refresh();
		},
	} );
}

/**
 * Restores the site to a checkpoint. It can take a while, so its progress and outcome show in
 * a notice that stays after the confirmation closes.
 */
export function useRestoreCheckpoint( site: Pick< SiteDetails, 'id' | 'name' > ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const refresh = useRefreshCheckpoints();
	return useMutation( {
		mutationFn: ( checkpointId: string ) => connector.restoreCheckpoint( site.id, checkpointId ),
		onMutate: () =>
			toast.processing(
				/* translators: %s: site name */
				sprintf( __( 'Restoring %s…' ), site.name ),
				{ id: `restore-checkpoint-${ site.id }` }
			),
		onSuccess: ( _result, _checkpointId, noticeId ) => {
			/* translators: %s: site name */
			toast.success( sprintf( __( '%s restored' ), site.name ), { id: noticeId } );
		},
		onError: ( error, _checkpointId, noticeId ) => {
			toast.error( __( 'Couldn’t restore the checkpoint' ), {
				id: noticeId,
				description: errorMessage( error ),
			} );
		},
		onSettled: () =>
			Promise.all( [ refresh(), queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } ) ] ),
	} );
}

export function useDeleteCheckpoint( siteId: string ) {
	const connector = useConnector();
	const refresh = useRefreshCheckpoints();
	return useMutation( {
		mutationFn: ( checkpointId: string ) => connector.deleteCheckpoint( siteId, checkpointId ),
		onSuccess: refresh,
	} );
}

export function useDeleteAllCheckpoints( siteId: string ) {
	const connector = useConnector();
	const refresh = useRefreshCheckpoints();
	return useMutation( {
		mutationFn: () => connector.deleteAllCheckpoints( siteId ),
		onSuccess: refresh,
	} );
}

export function useClearAllCheckpoints() {
	const connector = useConnector();
	const refresh = useRefreshCheckpoints();
	return useMutation( {
		mutationFn: () => connector.clearAllCheckpoints(),
		onSuccess: refresh,
	} );
}

/** Turns checkpoints on or off for the site; null follows the app's setting. */
export function useSetSiteCheckpointsEnabled( siteId: string ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( enabled: boolean | null ) =>
			connector.setSiteCheckpointsEnabled( siteId, enabled ),
		onSuccess: ( _result, enabled ) => {
			queryClient.setQueryData< SiteDetails[] >(
				SITES_QUERY_KEY,
				( sites ) =>
					sites?.map( ( site ) =>
						site.id === siteId ? { ...site, checkpointsEnabled: enabled ?? undefined } : site
					)
			);
		},
		onError: () => toast.error( __( 'Couldn’t save your settings' ) ),
	} );
}

/**
 * Says once that the storage limit deleted a site's oldest checkpoints. The CLI records the site
 * when it first happens, and the app marks it shown. Mount once near the app root.
 */
export function useCheckpointCapNotice(): void {
	const { data: preferences } = useUserPreferences();
	const { mutate: savePreferences } = useSaveUserPreferences();
	const notice = preferences?.checkpointCapNotice;
	useEffect( () => {
		if ( ! notice || notice.shown ) {
			return;
		}
		toast.warning(
			/* translators: %s: site name */
			sprintf( __( 'Old checkpoints of %s were deleted' ), notice.siteName ),
			{
				description: __(
					'Its checkpoints passed 5 GB, so the oldest automatic ones were deleted to make room.'
				),
			}
		);
		savePreferences( { checkpointCapNotice: { ...notice, shown: true } } );
	}, [ notice, savePreferences ] );
}
