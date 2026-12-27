import { DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { getSiteOperationLabel } from '@studio/common/lib/site-operation-labels';
import { classifySyncFailure } from '@studio/common/lib/sync/classify-sync-failure';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useContext, useEffect, useMemo, useRef } from 'react';
import {
	clearToast,
	dismissToast,
	openStudioLogsAction,
	toast,
	type ToastAction,
} from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { PortConflictError } from '@/data/core/port-conflict';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { updateSiteAgents } from '@/data/queries/use-site-agents';
import { WP_VERSION_QUERY_KEY } from '@/data/queries/use-wordpress-versions';
import { updateResponsivePreview } from '@/data/responsive-preview';
import {
	isSiteRestarting,
	RESTART_SITE_MUTATION_KEY,
	SITES_QUERY_KEY,
	useIsSiteRestarting,
} from '@/data/site-restarts';
import { useOpenSite } from '@/data/use-open-site';
import { OpenSettingsContext } from '@/data/use-open-settings';
import { CloseSitePanelContext } from '@/data/use-panel-command';
import type { Connector, CreateSiteParams, SiteDetails } from '@/data/core';
import type { SiteEvent, SiteListItem } from '@studio/common/lib/cli-events';
import type { SiteOperationKind } from '@studio/common/lib/site-operation';
import type { QueryClient } from '@tanstack/react-query';
import { getSiteDisplayName } from '@/data/site-display-name';

export { SITES_QUERY_KEY };

// The index route's redirect `beforeLoad` fetches the site and session lists to
// choose a destination. Refreshing those lists after a delete with the default
// `cancelRefetch: true` cancels that in-flight fetch, surfacing a `CancelledError`
// in the router's error boundary (a red error flashes and recovers). Keeping the
// in-flight fetch alive lets it settle with the fresh post-delete data instead.
const KEEP_INFLIGHT_FETCH = { cancelRefetch: false } as const;

const START_SITE_MUTATION_KEY = [ 'startSite' ] as const;
const STOP_SITE_MUTATION_KEY = [ 'stopSite' ] as const;
const SITE_CREATED_NOTICE_DELAY_MS = 320;
// Keyed so progress survives navigation: a `useMutation` observer dies with the
// component that created it, so a remounted screen would report "idle" while
// the work is still running. Counting the mutation cache instead is the same
// trick `useIsSiteStarting` uses.
export const EXPORT_FULL_SITE_MUTATION_KEY = [ 'exportFullSite' ] as const;
export const EXPORT_DATABASE_MUTATION_KEY = [ 'exportDatabase' ] as const;

export async function fetchSites( connector: Connector, queryClient: QueryClient ) {
	const sites = await connector.getSites();
	for ( const site of sites ) {
		if ( ! site.running ) updateSiteAgents( queryClient, site.id, false );
		if ( ! site.running && ! isSiteRestarting( queryClient, site.id ) )
			updateResponsivePreview( site.id, { enabled: false } );
	}
	return sites;
}

export function useSites() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useQuery( {
		queryKey: SITES_QUERY_KEY,
		queryFn: () => fetchSites( connector, queryClient ),
		// Also catches running states that changed without a site event (e.g. a daemon crash).
		refetchInterval: 2 * 60 * 1000,
		// The sidebar mounts another reader once the list stops loading: a failed
		// list refetched on each new mount would go back to loading, unmount that
		// reader, fail again and repeat forever.
		retryOnMount: false,
	} );
}

export function notifySiteCreated(
	{ name, path, running }: { name: string; path?: string; running?: boolean },
	action?: ToastAction
) {
	// translators: %s is the site name.
	toast.success( sprintf( __( 'Site created: %s' ), getSiteDisplayName( name ) ), {
		id: path ? `create-site:${ path }` : undefined,
		action,
		// Leave time for the preview to open when entering the first site.
		delayMs: running && ! action ? SITE_CREATED_NOTICE_DELAY_MS : undefined,
	} );
}

export function useCreateSite() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( params: CreateSiteParams ) => connector.createSite( params ),
		onSuccess: async ( _site, { path } ) => {
			await queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } );
			// Clear any earlier failure. The dialog announces success after setup finishes.
			clearToast( `create-site:${ path }` );
		},
		onError: ( error, { name, path } ) =>
			// translators: %s is the site name.
			toast.error( sprintf( __( 'Couldn’t create site: %s' ), name ), {
				id: `create-site:${ path }`,
				description: getErrorMessage( error ),
				action: openStudioLogsAction( connector ),
				durationMs: 0,
			} ),
	} );
}

interface DeleteSiteInput {
	id: string;
	// Defaults to true so the delete confirmation can omit the flag and the
	// caller still removes the site folder from disk.
	deleteFiles?: boolean;
}

export function useDeleteSite() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( { id, deleteFiles = true }: DeleteSiteInput ) =>
			connector.deleteSite( id, deleteFiles ),
		// Deleting a site also deletes its chat sessions (CLI `site delete`), so
		// refresh the session list alongside the site list. `exact` keeps this
		// off the open session's own detail query, which would refetch into a
		// 404 for the just-deleted session.
		onSuccess: () =>
			Promise.all( [
				queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY }, KEEP_INFLIGHT_FETCH ),
				queryClient.invalidateQueries(
					{ queryKey: SESSIONS_QUERY_KEY, exact: true },
					KEEP_INFLIGHT_FETCH
				),
			] ),
	} );
}

export function useCopySite() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const openSite = useOpenSite();
	return useMutation( {
		mutationFn: ( sourceSiteId: string ) => connector.copySite( sourceSiteId ),
		onMutate: ( sourceSiteId ) =>
			toast.processing( __( 'Duplicating site…' ), {
				id: `duplicate-${ sourceSiteId }`,
			} ),
		onSuccess: ( site, _sourceSiteId, noticeId ) => {
			/* translators: %s: name of the new copy of a site */
			toast.success( sprintf( __( 'Site duplicated: %s' ), getSiteDisplayName( site.name ) ), {
				id: noticeId,
				action: { label: __( 'Open site' ), onClick: () => openSite( site ) },
			} );
			return queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } );
		},
		onError: ( error, _sourceSiteId, noticeId ) =>
			toast.error( __( 'Failed to copy site' ), { id: noticeId, description: error.message } ),
	} );
}

function getExportFailureNotice( error: unknown, databaseOnly: boolean ) {
	const description = getErrorMessage( error );
	if (
		( isErrnoException( error ) && error.code === 'ENOSPC' ) ||
		classifySyncFailure( description ) === 'disk_full'
	) {
		return {
			title: databaseOnly
				? __( 'Free up disk space to export this database' )
				: __( 'Free up disk space to export this site' ),
		};
	}
	return {
		title: databaseOnly ? __( 'Failed to export database' ) : __( 'Failed to export site' ),
		description,
	};
}

function useExportSite( databaseOnly: boolean ) {
	const connector = useConnector();
	return useMutation( {
		mutationKey: databaseOnly ? EXPORT_DATABASE_MUTATION_KEY : EXPORT_FULL_SITE_MUTATION_KEY,
		mutationFn: async ( siteId: string ) => {
			const id = `export-${ databaseOnly ? 'database' : 'site' }-${ siteId }`;
			try {
				const result = await connector[ databaseOnly ? 'exportDatabase' : 'exportFullSite' ](
					siteId,
					{
						onStarted: () =>
							toast.processing(
								databaseOnly ? __( 'Exporting database…' ) : __( 'Exporting site…' ),
								{ id }
							),
					}
				);
				if ( result !== null ) {
					toast.success( databaseOnly ? __( 'Database exported' ) : __( 'Site exported' ), {
						id,
						icon: databaseOnly ? 'database' : undefined,
					} );
				}
				return result;
			} catch ( error ) {
				const { title, description } = getExportFailureNotice( error, databaseOnly );
				toast.error( title, { id, description, action: openStudioLogsAction( connector ) } );
				throw error;
			}
		},
	} );
}

export const useExportFullSite = () => useExportSite( false );
export const useExportDatabase = () => useExportSite( true );

// Invalidation is awaited inside `mutationFn` (not `onSettled`) so
// `isPending` stays true until `site.running` reflects the new state. The
// site's own status reports a start or stop, so only failures toast.
export function useStartSite() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const openSettings = useContext( OpenSettingsContext );
	const retry = useRef< ( id: string ) => void >( undefined );
	const mutation = useMutation( {
		mutationKey: START_SITE_MUTATION_KEY,
		// Returns false when the start was skipped, so nothing keyed off success
		// claims a site came up.
		mutationFn: async ( id: string ): Promise< boolean > => {
			// A stop this window fired moments ago hasn't been recorded by the CLI
			// yet, and a start racing it loops. Deliberately the only
			// pre-flight: everything else is the CLI's call, so a stale cache
			// can't silently swallow a start.
			if ( isSiteMutating( queryClient, STOP_SITE_MUTATION_KEY, id ) ) {
				return false;
			}
			const previousStop = latestSiteStop( queryClient, id )?.mutationId;
			const site = await connector.startSite( id );
			// The stop's reply can arrive first. Let it own the final running state.
			const stop = latestSiteStop( queryClient, id );
			if ( stop && stop.mutationId !== previousStop && stop.state.status !== 'error' ) return false;
			await showSite( queryClient, site );
			dismissToast( `start-${ id }` );
			dismissToast( `busy-${ id }` );
			return site?.running !== false;
		},
		onError: ( error, id ) => {
			if (
				showBusyNotice( queryClient, id, __( 'Try starting the site again when this finishes.' ) )
			)
				return;
			const conflict = error instanceof PortConflictError ? error.conflict : undefined;
			const holder = conflict?.holder;
			if ( conflict?.canChangeSitePort && connector.capabilities.localMachine && openSettings ) {
				const { port, suggestedPort } = conflict;
				const title = holder?.isStudioSite
					? /* translators: %d: port number. */ sprintf(
							__( 'Another site is using port %d' ),
							port
					  )
					: holder
					? sprintf(
							/* translators: 1: app name, 2: port number. */ __( '%1$s is using port %2$d' ),
							holder.name,
							port
					  )
					: sprintf( /* translators: %d: port number. */ __( 'Port %d is in use' ), port );
				toast.error( title, {
					id: `start-${ id }`,
					durationMs: 0,
					action: {
						label: __( 'Change port…' ),
						onClick: () =>
							openSettings( 'site', id, 'site-port', { portRecovery: suggestedPort ?? true } ),
					},
				} );
				return;
			}
			if ( holder && connector.closePortHolder ) {
				const { port } = conflict;
				const title = holder.isStudioSite
					? __( 'Another site is blocking startup' )
					: /* translators: 1: app name, 2: port number. */
					  sprintf( __( '%1$s is using port %2$d' ), holder.name, port );
				toast.error( title, {
					id: `start-${ id }`,
					durationMs: 0,
					action: {
						label: holder.isStudioSite ? __( 'Try again' ) : __( 'Close and retry' ),
						onClick: async () => {
							await connector.closePortHolder?.( port, holder.pid );
							retry.current?.( id );
						},
					},
				} );
				return;
			}
			toast.error( __( 'Failed to start site' ), {
				id: `start-${ id }`,
				description: getErrorMessage( error ),
				action: openStudioLogsAction( connector ),
			} );
		},
	} );
	useEffect( () => {
		retry.current = mutation.mutate;
	} );
	return mutation;
}

// A click can arrive before the start command has claimed the site. Wait for
// its acknowledgement, or for the start to settle.
function waitForStartToAcceptStop( client: QueryClient, id: string ): Promise< void > {
	const ready = () =>
		! isSiteMutating( client, START_SITE_MUTATION_KEY, id ) ||
		client.getQueryData< SiteDetails[] >( SITES_QUERY_KEY )?.find( ( site ) => site.id === id )
			?.operation?.cancelRequested !== undefined;
	if ( ready() ) return Promise.resolve();
	return new Promise( ( resolve ) => {
		const check = () => {
			if ( ready() ) {
				unsubscribeSites();
				unsubscribeMutations();
				resolve();
			}
		};
		const unsubscribeSites = client.getQueryCache().subscribe( check );
		const unsubscribeMutations = client.getMutationCache().subscribe( check );
	} );
}

export function useStopSite() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationKey: STOP_SITE_MUTATION_KEY,
		mutationFn: async ( id: string ) => {
			await waitForStartToAcceptStop( queryClient, id );
			await showSite( queryClient, await connector.stopSite( id ) );
			dismissToast( `stop-${ id }` );
			dismissToast( `busy-${ id }` );
			if ( ! isSiteRestarting( queryClient, id ) )
				updateResponsivePreview( id, { enabled: false } );
		},
		onError: ( error, id ) => {
			if (
				showBusyNotice( queryClient, id, __( 'Try stopping the site again when this finishes.' ) )
			)
				return;
			toast.error( __( 'Failed to stop site' ), {
				id: `stop-${ id }`,
				description: getErrorMessage( error ),
			} );
		},
	} );
}

export function useStopSiteAction() {
	const { mutate } = useStopSite();
	const closeSitePanel = useContext( CloseSitePanelContext );
	return ( siteId: string ) => {
		closeSitePanel?.( siteId );
		mutate( siteId );
	};
}

function latestSiteStop( queryClient: QueryClient, siteId: string ) {
	const stops = queryClient.getMutationCache().findAll( {
		mutationKey: STOP_SITE_MUTATION_KEY,
		predicate: ( mutation ) => mutation.state.variables === siteId,
	} );
	return stops.at( -1 );
}

export function getSiteStopState( queryClient: QueryClient, siteId: string ) {
	const stop = latestSiteStop( queryClient, siteId );
	return stop
		? {
				id: stop.mutationId,
				preservePanel: stop.state.status !== 'error',
				pending: stop.state.status === 'pending',
		  }
		: undefined;
}

export function useRestartSite() {
	const stop = useStopSite();
	const start = useStartSite();
	return useMutation( {
		mutationKey: RESTART_SITE_MUTATION_KEY,
		mutationFn: async ( id: string ) => {
			await stop.mutateAsync( id );
			await start.mutateAsync( id );
		},
	} );
}

interface UpdateSiteInput {
	site: SiteDetails;
	// Provided only when the user switched WP version; undefined means the
	// site stays on its current auto-updating track.
	wpVersion?: string;
	port?: number;
}

// Spaced values (1000, 2000, …), the convention of this stored field.
const toSortOrderUpdates = ( orderedSiteIds: string[] ) =>
	orderedSiteIds.map( ( siteId, index ) => ( { siteId, sortOrder: ( index + 1 ) * 1000 } ) );

// Persists the sidebar's manual site order. The new order is patched into the
// sites cache optimistically, so the UI — and the persisted query snapshot a
// reload hydrates from — reorders immediately; on error a refetch restores
// the stored truth.
export function useUpdateSitesSortOrder() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( orderedSiteIds: string[] ) =>
			connector.updateSitesSortOrder( toSortOrderUpdates( orderedSiteIds ) ),
		onMutate: ( orderedSiteIds ) => {
			const rank = new Map(
				toSortOrderUpdates( orderedSiteIds ).map( ( { siteId, sortOrder } ) => [
					siteId,
					sortOrder,
				] )
			);
			queryClient.setQueryData< SiteDetails[] >(
				SITES_QUERY_KEY,
				( sites ) =>
					sites?.map( ( site ) => {
						const sortOrder = rank.get( site.id );
						return sortOrder === undefined ? site : { ...site, sortOrder };
					} )
			);
		},
		onError: () => queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } ),
	} );
}

export function useUpdateSite() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		// The refetch is awaited so the settings form, which re-seeds from the
		// list once the save settles, never re-seeds from the pre-save site.
		mutationFn: async ( { site, wpVersion, port }: UpdateSiteInput ) => {
			if ( port === undefined ) {
				await connector.updateSite( site, wpVersion );
			} else {
				await connector.updateSite( site, wpVersion, port );
			}
			await queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } );
		},
		onSuccess: ( _data, { site, wpVersion } ) => {
			// Seed the applied version rather than refetching, which can still
			// report the pre-edit version and flash it back into the form.
			// `latest` is the auto-update mode, not a version, so there is
			// nothing to seed — refetch and let the read report what landed.
			if ( wpVersion && wpVersion !== DEFAULT_WORDPRESS_VERSION ) {
				queryClient.setQueryData( [ ...WP_VERSION_QUERY_KEY, site.id ], wpVersion );
			} else if ( wpVersion ) {
				void queryClient.invalidateQueries( {
					queryKey: [ ...WP_VERSION_QUERY_KEY, site.id ],
				} );
			}
			toast.success( __( 'Settings saved' ) );
		},
	} );
}

/**
 * The site that currently has Xdebug enabled — exclusive across sites — derived
 * from the loaded site list so the settings form can warn before enabling it
 * elsewhere. `enableXdebug` is already on every SiteDetails, so no separate call.
 */
export function useXdebugEnabledSite(): SiteDetails | null {
	const { data: sites } = useSites();
	return useMemo( () => sites?.find( ( site ) => site.enableXdebug ) ?? null, [ sites ] );
}

export function useIsSiteMutating(
	siteId: string | undefined,
	mutationKey: readonly string[]
): boolean {
	const count = useIsMutating( {
		mutationKey,
		predicate: ( mutation ) => mutation.state.variables === siteId,
	} );
	return count > 0;
}

// Imperative twin of `useIsSiteMutating`, for reading the same state from
// inside a `mutationFn` where hooks aren't available.
function isSiteMutating(
	queryClient: QueryClient,
	mutationKey: readonly string[],
	siteId: string
): boolean {
	return (
		queryClient.isMutating( {
			mutationKey,
			predicate: ( mutation ) => mutation.state.variables === siteId,
		} ) > 0
	);
}

/** Waits for a start or restart of the site that's under way in this window. */
export async function waitForSiteStart( queryClient: QueryClient, siteId: string ) {
	await new Promise< void >( ( resolve ) => {
		const check = () => {
			if (
				isSiteMutating( queryClient, START_SITE_MUTATION_KEY, siteId ) ||
				isSiteMutating( queryClient, RESTART_SITE_MUTATION_KEY, siteId )
			) {
				return;
			}
			unsubscribe();
			resolve();
		};
		const unsubscribe = queryClient.getMutationCache().subscribe( check );
		check();
	} );
}

/**
 * Why an action on this site failed, worded from the operation on the cached
 * record. Only ever used to phrase an error that already happened, so a cache
 * that's a beat behind costs nothing — unlike using it to *decide*, which would
 * silently swallow the action.
 */
function showBusyNotice( queryClient: QueryClient, siteId: string, description: string ) {
	const sites = queryClient.getQueryData< SiteDetails[] >( SITES_QUERY_KEY );
	const site = sites?.find( ( item ) => item.id === siteId );
	if ( ! site?.operation ) return false;
	/* translators: 1: site name, 2: operation in progress, e.g. “Importing”. */
	toast.info(
		sprintf(
			__( '%1$s: %2$s' ),
			getSiteDisplayName( site.name ),
			getSiteOperationLabel( site.operation.kind )
		),
		{
			id: `busy-${ siteId }`,
			description,
		}
	);
	return true;
}

export function useIsSiteStarting( siteId: string | undefined ): boolean {
	return useIsSiteMutating( siteId, START_SITE_MUTATION_KEY );
}

export function useIsSiteStopping( siteId: string | undefined ): boolean {
	return useIsSiteMutating( siteId, STOP_SITE_MUTATION_KEY );
}

/**
 * The operation currently holding the site, or null. Read from the site record
 * the CLI writes, so it covers work the agent or another Studio window started,
 * not just this client's own mutations.
 */
export function useSiteOperation( site: SiteDetails | undefined ): SiteOperationKind | null {
	return site?.operation?.kind ?? null;
}

/**
 * Whether a pull left the site partly written: one is running or was interrupted (`pulling`), or the
 * last one failed. `studio site start` refuses such a site until a pull finishes it, so nothing here
 * should offer or attempt a start.
 */
export function isSiteIncomplete( site: Pick< SiteDetails, 'status' > | undefined ): boolean {
	return site?.status === 'pulling' || site?.status === 'pull-failed';
}

/**
 * Whether the site is mid-transition and its actions should be disabled. Folds
 * this client's in-flight start/stop — which lands before the CLI writes its
 * operation — into the CLI's authoritative view.
 */
export function useIsSiteBusy( site: SiteDetails | undefined ): boolean {
	const isStarting = useIsSiteStarting( site?.id );
	const isStopping = useIsSiteStopping( site?.id );
	const operation = useSiteOperation( site );
	const isRestarting = useIsSiteRestarting( site );
	return isStarting || isStopping || isRestarting || operation !== null;
}

/**
 * Writes the site an event carries into the cached list, so it needs no
 * refetch. False when the list can't take it: no list yet, a site it doesn't
 * have, or a create or delete, which change which sites there are.
 */
function applySiteEvent( queryClient: QueryClient, event: SiteEvent ): boolean {
	if ( event.event === SITE_EVENTS.UPDATED ) {
		updateSiteAgents( queryClient, event.siteId, event.running );
	}
	if (
		event.event === SITE_EVENTS.UPDATED &&
		! event.running &&
		! isSiteRestarting( queryClient, event.siteId )
	) {
		updateResponsivePreview( event.siteId, { enabled: false } );
	}
	const { site } = event;
	const sites = queryClient.getQueryData< SiteDetails[] >( SITES_QUERY_KEY );
	const cached = sites?.find( ( item ) => item.id === site?.id );
	const applies =
		event.event === SITE_EVENTS.UPDATED || event.event === SITE_EVENTS.OPERATIONS_CHANGED;
	if ( ! site || ! sites || ! cached || ! applies ) {
		return false;
	}
	const updated: SiteDetails = {
		...site,
		// An operation change says nothing about whether the site is running.
		running: event.event === SITE_EVENTS.UPDATED ? event.running : cached.running,
	};
	queryClient.setQueryData< SiteDetails[] >(
		SITES_QUERY_KEY,
		sites.map( ( item ) => ( item === cached ? updated : item ) )
	);
	return true;
}

/** Shows the site a start or stop reported, or reads the list when there's none to show. */
async function showSite( queryClient: QueryClient, site: SiteListItem | void ): Promise< void > {
	const applied =
		site &&
		applySiteEvent( queryClient, {
			event: SITE_EVENTS.UPDATED,
			siteId: site.id,
			running: site.running,
			site,
		} );
	if ( ! applied ) {
		await queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } );
	}
}

/**
 * Keeps the cached site list in sync with main-process events (site created,
 * updated, started, stopped, deleted). Mount once near the app root.
 */
export function useSyncSitesWithEvents(): void {
	const connector = useConnector();
	const queryClient = useQueryClient();
	useEffect( () => {
		return connector.onSiteEvent( ( event ) => {
			const applied = applySiteEvent( queryClient, event );
			// Keeping the in-flight fetch means joining it, and it may have read the
			// sites before this event (an operation's release lands moments after its
			// acquire). Refetch once more after it settles so the event isn't lost.
			const joinsInFlightFetch = queryClient.isFetching( { queryKey: SITES_QUERY_KEY } ) > 0;
			if ( ! applied || joinsInFlightFetch ) {
				void queryClient
					.invalidateQueries( { queryKey: SITES_QUERY_KEY }, KEEP_INFLIGHT_FETCH )
					.then( () =>
						joinsInFlightFetch
							? queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY }, KEEP_INFLIGHT_FETCH )
							: undefined
					);
			}
			// Site deletion deletes the site's chat sessions (CLI `site delete`),
			// so refresh the session list too. Scoped to deletes: start/stop
			// events fire often and don't affect sessions. `exact` keeps this off
			// the open session's own detail query.
			if ( event.event === SITE_EVENTS.DELETED ) {
				void queryClient.invalidateQueries(
					{ queryKey: SESSIONS_QUERY_KEY, exact: true },
					KEEP_INFLIGHT_FETCH
				);
			}
		} );
	}, [ connector, queryClient ] );
}

// Boot-time counterpart of the "Stop, restart on next launch" quit behavior:
// those sites keep their autoStart flag when stopped on quit, and the renderer
// starts them again on launch. Reads the list this launch, joining the fetch
// already in flight, because the persisted list predates the flags the quit set.
export function useAutoStartSites(): void {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const { mutate: startSite } = useStartSite();
	const startedRef = useRef( false );
	useEffect( () => {
		if ( startedRef.current ) {
			return;
		}
		startedRef.current = true;
		void queryClient
			.fetchQuery( { queryKey: SITES_QUERY_KEY, queryFn: () => connector.getSites() } )
			.then( ( sites ) => {
				for ( const site of sites ) {
					if ( site.autoStart && ! site.running && ! isSiteIncomplete( site ) ) {
						startSite( site.id );
					}
				}
			} )
			.catch( () => undefined );
	}, [ connector, queryClient, startSite ] );
}
