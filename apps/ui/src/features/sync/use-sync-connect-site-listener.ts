import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { classifySyncFailure } from '@studio/common/lib/sync/classify-sync-failure';
import { getSyncSiteTracksProps } from '@studio/common/lib/sync/sync-type';
import { getProviderSites } from '@studio/providers';
import { isCancelledError, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { dismissToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	accountSitesQuery,
	publishTargetQueryKey,
	remotePublishTargetKey,
	remoteSitesQueryKey,
} from '@/data/queries/use-remote-sites';
import type { Connector, SyncSite } from '@/data/core';

type ConnectSiteEvent = Parameters< Parameters< Connector[ 'onSyncConnectSite' ] >[ 0 ] >[ 0 ];
export type AutoPushRequest = { siteId: string; remoteSiteId: number };

// Right after checkout, WordPress.com can leave the new site out of the
// account's list, or list it before its hosting features are active.
export const SITE_READY_TIMEOUT_MS = 120_000;
const SITE_READY_POLL_MS = 5_000;
const isSettling = ( remote: SyncSite | undefined ) =>
	! remote || remote.syncSupport === 'needs-transfer';
const wait = ( ms: number ) => new Promise( ( resolve ) => setTimeout( resolve, ms ) );

const connectFailureMessage = ( error: unknown ) =>
	isCancelledError( error )
		? __( 'Couldn’t load your WordPress.com sites.' )
		: error instanceof Error
		? error.message
		: String( error );

// Why the website picked at checkout couldn't be connected, per
// local site, with the event to replay on Try again.
const setupFailures = new Map< string, { error: string; event: ConnectSiteEvent } >();
const listeners = new Set< () => void >();
let receive: ( ( event: ConnectSiteEvent ) => void ) | null = null;

function setSetupFailure( siteId: string, failure?: { error: string; event: ConnectSiteEvent } ) {
	if ( failure ) {
		setupFailures.set( siteId, failure );
	} else if ( ! setupFailures.delete( siteId ) ) {
		return;
	}
	listeners.forEach( ( listener ) => listener() );
}

export function usePublishSetupError( siteId: string ): string | undefined {
	return useSyncExternalStore(
		( listener ) => {
			listeners.add( listener );
			return () => listeners.delete( listener );
		},
		() => setupFailures.get( siteId )?.error
	);
}

export function retryPublishSetup( siteId: string ) {
	const failure = setupFailures.get( siteId );
	setSetupFailure( siteId );
	if ( failure ) {
		receive?.( failure.event );
	}
}

export const clearPublishSetupError = ( siteId: string ) => setSetupFailure( siteId );

// Bridges the `wp-studio://sync-connect-site` deep link into apps/ui. The
// main-process routes the URL through `handleSyncConnectSiteDeeplink`, which
// fires a `sync-connect-site` IPC event carrying the freshly picked remote
// site id and the local Studio site id the connection belongs to. This hook
// persists the connection and refreshes the cache so the Publish panel updates
// without requiring a full app reload. Returns the publish to start once a
// site connects after checkout, for `SyncAutoPush` to run.
export function useSyncConnectSiteListener(): AutoPushRequest | null {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const sites = getProviderSites( 'wpcom' );
	const [ autoPush, setAutoPush ] = useState< AutoPushRequest | null >( null );
	// The deep link can arrive more than once for the same checkout.
	const handled = useRef( new Set< string >() );

	const listSites = () =>
		queryClient.fetchQuery( {
			...accountSitesQuery( connector, 'wpcom' ),
			staleTime: 0,
		} );
	const findNewSite = async ( remoteSiteId: number, noticeId: string ) => {
		const deadline = Date.now() + SITE_READY_TIMEOUT_MS;
		for (;;) {
			let remote: SyncSite | undefined;
			try {
				remote = ( await listSites() ).find( ( site ) => site.id === remoteSiteId );
			} catch ( error ) {
				if ( Date.now() >= deadline ) throw error;
			}
			if ( ! isSettling( remote ) || Date.now() >= deadline ) return remote;
			toast.processing( __( 'Setting up your new site…' ), { id: noticeId } );
			await wait( SITE_READY_POLL_MS );
		}
	};

	const handleConnect = useEffectEvent( async ( event: ConnectSiteEvent ) => {
		const { remoteSiteId, studioSiteId } = event;
		const key = `${ studioSiteId }:${ remoteSiteId }`;
		if ( handled.current.has( key ) ) {
			return;
		}
		handled.current.add( key );
		const connectedSites = () =>
			queryClient.getQueryData< SyncSite[] >( remoteSitesQueryKey( 'wpcom', studioSiteId ) ) ?? [];
		const noticeId = `sync-connect-${ studioSiteId }`;
		let connected = false;
		try {
			const remote = await findNewSite( remoteSiteId, noticeId );
			if ( ! remote ) {
				throw new Error( __( 'WordPress.com hasn’t finished setting up your new website.' ) );
			}
			const issue = sites.issue?.( remote, 'push' );
			if ( issue ) {
				throw new Error( issue );
			}
			const siteToSave: SyncSite = {
				...remote,
				localSiteId: studioSiteId,
				syncSupport: 'already-connected',
				...( event.autoOpenPush ? { launchAfterPush: true } : {} ),
			};
			await connector.connectRemoteSite( 'wpcom', studioSiteId, siteToSave );
			connected = true;
			setSetupFailure( studioSiteId );
			dismissToast( noticeId );
			if ( event.autoOpenPush ) {
				queryClient.setQueryData(
					publishTargetQueryKey( studioSiteId ),
					remotePublishTargetKey( 'wpcom', remote.id )
				);
				// The person paid to publish: push now rather than ask again.
				setAutoPush( { siteId: studioSiteId, remoteSiteId: remote.id } );
			}
			void connector.trackEvent(
				TRACKS_EVENTS.SYNC_CONNECT,
				{
					success: true,
					num_of_sites: connectedSites().filter( ( { id } ) => id !== remoteSiteId ).length + 1,
					...getSyncSiteTracksProps( siteToSave ),
				},
				studioSiteId
			);
		} catch ( error ) {
			handled.current.delete( key );
			const message = connectFailureMessage( error );
			setSetupFailure( studioSiteId, { error: message, event } );
			toast.error( __( 'Couldn’t connect your new site' ), {
				id: noticeId,
				description: message,
				durationMs: 0,
				action: { label: __( 'Try again' ), onClick: () => retryPublishSetup( studioSiteId ) },
			} );
			if ( ! connected ) {
				void connector.trackEvent(
					TRACKS_EVENTS.SYNC_CONNECT,
					{
						success: false,
						failure_reason: classifySyncFailure( error, { phase: 'site_fetch' } ),
						num_of_sites: connectedSites().length,
					},
					studioSiteId
				);
			}
		} finally {
			void queryClient.invalidateQueries( {
				queryKey: remoteSitesQueryKey( 'wpcom', studioSiteId ),
			} );
		}
	} );

	useEffect( () => {
		receive = ( event ) => void handleConnect( event );
		const unsubscribe = connector.onSyncConnectSite( ( event ) => {
			setSetupFailure( event.studioSiteId );
			receive?.( event );
		} );
		return () => {
			receive = null;
			unsubscribe();
		};
	}, [ connector ] );

	return autoPush;
}
