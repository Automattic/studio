import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { clearToast, errorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import type { SiteDetails } from '@/data/core';
import { getSiteDisplayName } from '@/data/site-display-name';
import type { SitesProviderId } from '@studio/providers';

const RESTORE_CHECKPOINT_KEY = 'restore-checkpoint';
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

/** The bytes the site's checkpoints use. */
export function useCheckpointStorage( siteId: string ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...CHECKPOINT_STORAGE_QUERY_KEY, siteId ],
		queryFn: () => connector.getCheckpointStorage( siteId ),
		enabled: !! connector.capabilities.checkpoints,
	} );
}

// Every change to a site's checkpoints changes the space they use.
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
		mutationKey: [ RESTORE_CHECKPOINT_KEY, site.id ],
		mutationFn: ( checkpointId: string ) => connector.restoreCheckpoint( site.id, checkpointId ),
		onMutate: () =>
			toast.processing(
				/* translators: %s: site name */
				sprintf( __( 'Restoring %s…' ), getSiteDisplayName( site.name ) ),
				{ id: `restore-checkpoint-${ site.id }` }
			),
		onSuccess: ( _result, _checkpointId, noticeId ) => {
			/* translators: %s: site name */
			toast.success( sprintf( __( '%s restored' ), getSiteDisplayName( site.name ) ), {
				id: noticeId,
			} );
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

/** Switches automatic checkpoints on or off for one site. */
export function useSetSiteCheckpointsEnabled( siteId: string ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationKey: [ 'site-checkpoints-enabled', siteId ],
		mutationFn: ( enabled: boolean ) => connector.setSiteCheckpointsEnabled( siteId, enabled ),
		onSuccess: async ( _result, enabled ) => {
			await queryClient.cancelQueries( { queryKey: SITES_QUERY_KEY } );
			queryClient.setQueryData< SiteDetails[] >(
				SITES_QUERY_KEY,
				( sites ) =>
					sites?.map( ( site ) =>
						site.id === siteId ? { ...site, checkpointsEnabled: enabled ? undefined : false } : site
					)
			);
		},
	} );
}

/** Whether a local or server checkpoint of the site is being restored. */
export function useIsRestoringCheckpoint( siteId: string ) {
	return useIsMutating( { mutationKey: [ RESTORE_CHECKPOINT_KEY, siteId ] } ) > 0;
}

function serverCheckpointsKey(
	siteId: string,
	provider: SitesProviderId,
	remoteSiteId: string | number
) {
	return [ 'server-checkpoints', siteId, provider, remoteSiteId ] as const;
}

/** What pushes of the site left on its live site's server, newest first. Reading it connects there. */
export function useServerCheckpoints(
	siteId: string,
	provider: SitesProviderId,
	remoteSiteId: string | number
) {
	const connector = useConnector();
	return useQuery( {
		queryKey: serverCheckpointsKey( siteId, provider, remoteSiteId ),
		queryFn: () => connector.getServerCheckpoints( siteId, provider, remoteSiteId ),
		enabled: !! connector.capabilities.serverCheckpoints,
		refetchOnMount: 'always',
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		retry: false,
		meta: { persist: false },
	} );
}

/** Why server checkpoints couldn't be read or restored, or undefined when the cause isn't known. */
export function serverCheckpointErrorDescription( error: unknown ): string | undefined {
	switch ( /^\[(\w+)\]/.exec( errorMessage( error ) )?.[ 1 ] ) {
		case 'no_server_checkpoints':
			return __( 'This site’s plan doesn’t include SSH. Use its Jetpack backups instead.' );
		case 'ssh_connect':
			return __( 'WordPress Studio couldn’t reach the server.' );
		case 'ssh_auth':
			return __( 'The server didn’t accept your SSH key.' );
		case 'ssh_host_key':
			return __( 'The server’s SSH host key isn’t trusted. Connect the site again.' );
		case 'auth_required':
			return __( 'Log in to WordPress.com to see them.' );
	}
	return knownErrorDescription( error );
}

/**
 * Restores a server checkpoint. A notice follows it, which outlasts the dialog that started it. While
 * `isDialogOpen`, that dialog shows a failure instead.
 */
export function useRestoreServerCheckpoint(
	siteId: string,
	provider: SitesProviderId,
	remoteSiteId: string | number,
	name: string,
	isDialogOpen: () => boolean
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationKey: [ RESTORE_CHECKPOINT_KEY, siteId ],
		mutationFn: ( checkpointId: string ) =>
			connector.restoreServerCheckpoint( siteId, provider, remoteSiteId, checkpointId ),
		onMutate: () =>
			toast.processing(
				/* translators: %s: live site name */
				sprintf( __( 'Restoring %s…' ), name ),
				{ id: `restore-server-checkpoint-${ siteId }` }
			),
		onSuccess: ( _result, _checkpointId, noticeId ) => {
			/* translators: %s: live site name */
			toast.success( sprintf( __( '%s restored' ), name ), { id: noticeId } );
		},
		onError: ( error, _checkpointId, noticeId ) => {
			if ( isDialogOpen() ) {
				if ( noticeId ) clearToast( noticeId );
				return;
			}
			toast.error( __( 'Couldn’t restore the checkpoint' ), {
				id: noticeId,
				description: serverCheckpointErrorDescription( error ),
			} );
		},
		// A restore that failed can have saved a checkpoint too.
		onSettled: () =>
			queryClient.invalidateQueries( {
				queryKey: serverCheckpointsKey( siteId, provider, remoteSiteId ),
			} ),
	} );
}
