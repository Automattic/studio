import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { classifySyncFailure } from '@studio/common/lib/sync/classify-sync-failure';
import { getSyncSiteTracksProps } from '@studio/common/lib/sync/sync-type';
import {
	formatRemoteSite,
	getProvider,
	getProviderSites,
	type ProviderSites,
	type SitesProviderId,
} from '@studio/providers';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { getAccountJourney, scopeAccountJourney } from '@/data/account-analytics';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { invalidateAddedSites } from '@/data/queries/use-live-sites';
import { useCreateSite, useDeleteSite, useStartSite } from '@/data/queries/use-sites';
import { usePullSite } from '@/data/queries/use-sync-site';
import { requestHeaderPanel } from '@/data/use-open-header-panel';
import { useAddSite } from './context';
import type { CreateSiteParams, SiteDetails } from '@/data/core';

type ConnectSiteStage = 'create' | 'connect' | 'pull' | 'open';

interface ConnectSiteLifecycle {
	createLocalSite: () => Promise< SiteDetails >;
	persistConnection: ( localSiteId: string ) => Promise< void >;
	pullRemoteSite: ( localSiteId: string ) => Promise< void >;
	startLocalSite: ( localSiteId: string ) => Promise< void >;
	openLocalSite: ( localSiteId: string ) => Promise< void >;
	deleteLocalSite: ( localSiteId: string ) => Promise< void >;
	onStage?: ( stage: ConnectSiteStage ) => void;
}

export class ConnectSiteLifecycleError extends Error {
	readonly connectionPersisted: boolean;
	readonly localSiteId: string | undefined;

	constructor( error: unknown, connectionPersisted: boolean, localSiteId?: string ) {
		super( error instanceof Error ? error.message : 'Failed to connect site.' );
		this.name = 'ConnectSiteLifecycleError';
		this.connectionPersisted = connectionPersisted;
		this.localSiteId = localSiteId;
	}
}

export async function runConnectSiteLifecycle( {
	createLocalSite,
	persistConnection,
	pullRemoteSite,
	startLocalSite,
	openLocalSite,
	deleteLocalSite,
	onStage,
}: ConnectSiteLifecycle ): Promise< SiteDetails > {
	let localSite: SiteDetails | undefined;
	let connectionPersisted = false;

	try {
		onStage?.( 'create' );
		localSite = await createLocalSite();
		onStage?.( 'connect' );
		await persistConnection( localSite.id );
		connectionPersisted = true;

		const localSiteId = localSite.id;
		onStage?.( 'pull' );
		void ( async () => {
			try {
				await pullRemoteSite( localSiteId );
			} catch {
				return;
			}
			await startLocalSite( localSiteId ).catch( () => undefined );
		} )();
		onStage?.( 'open' );
		await openLocalSite( localSiteId );
		return localSite;
	} catch ( error ) {
		if ( localSite && ! connectionPersisted ) {
			await deleteLocalSite( localSite.id ).catch( () => undefined );
		}
		throw new ConnectSiteLifecycleError( error, connectionPersisted, localSite?.id );
	}
}

/**
 * Creates the local site for a remote one and connects it, then opens it while
 * the pull runs in the background, in its Publish panel. A failure before the
 * connection is saved removes the local site and throws.
 */
export function useConnectSite() {
	const connector = useConnector();
	const navigate = useNavigate();
	const createSite = useCreateSite();
	const deleteSite = useDeleteSite();
	const pullSite = usePullSite();
	const startSite = useStartSite();
	const queryClient = useQueryClient();
	const { isDialogOpen, setProgress, placeNewSite } = useAddSite();

	return async (
		provider: SitesProviderId,
		remote: ProviderSites[ SitesProviderId ],
		params: CreateSiteParams
	) => {
		const { label } = getProvider( provider );
		const journey = getAccountJourney( connector, 'connect_site' );
		try {
			await runConnectSiteLifecycle( {
				createLocalSite: async () => {
					const site = await createSite.mutateAsync( {
						...params,
						skipStart: true,
						flowType: 'sync',
					} );
					placeNewSite( site.id );
					return site;
				},
				persistConnection: async ( localSiteId ) => {
					try {
						await connector.connectRemoteSite( provider, localSiteId, remote );
					} catch ( error ) {
						await connector
							.trackEvent(
								TRACKS_EVENTS.SYNC_CONNECT,
								{
									success: false,
									...getSyncSiteTracksProps( remote, provider ),
									failure_reason: classifySyncFailure( error, { phase: 'storage_write' } ),
									num_of_sites: 0,
								},
								localSiteId
							)
							.catch( () => undefined );
						throw error;
					}
					void invalidateAddedSites( queryClient, provider );
					scopeAccountJourney( connector, journey, `${ localSiteId }:${ remote.id }` );
					// The local site is created by this same flow, so it always ends up
					// with exactly this one connection.
					void connector.trackEvent(
						TRACKS_EVENTS.SYNC_CONNECT,
						{
							success: true,
							num_of_sites: 1,
							...getSyncSiteTracksProps( remote, provider ),
						},
						localSiteId
					);
				},
				pullRemoteSite: async ( localSiteId ) => {
					await pullSite.mutateAsync( {
						provider,
						siteId: localSiteId,
						remoteSiteId: remote.id,
					} );
				},
				startLocalSite: async ( localSiteId ) => {
					await startSite.mutateAsync( localSiteId );
				},
				openLocalSite: async ( localSiteId ) => {
					if ( ! isDialogOpen() ) return;
					requestHeaderPanel( {
						panel: 'publish',
						siteId: localSiteId,
						view: 'publish',
						provider,
						remoteSiteId: remote.id,
					} );
					return navigate( { to: '/sites/$siteId', params: { siteId: localSiteId } } );
				},
				deleteLocalSite: async ( localSiteId ) => {
					await deleteSite.mutateAsync( { id: localSiteId, deleteFiles: true } );
				},
				onStage: ( stage ) => {
					const messages = {
						create: __( 'Creating the local site…' ),
						connect: sprintf(
							/* translators: %s: hosting provider name. */
							__( 'Saving the %s connection…' ),
							label
						),
						pull: __( 'Pulling the live site into WordPress Studio…' ),
						open: __( 'Opening the local site…' ),
					};
					setProgress( messages[ stage ] );
				},
			} );
		} catch ( error ) {
			if ( ! ( error instanceof ConnectSiteLifecycleError && error.connectionPersisted ) ) {
				throw error;
			}
			toast.error( __( 'Site setup didn’t finish' ), {
				description: sprintf(
					/* translators: %s: hosting provider name. */
					__( 'Your local site and its %s connection were kept.' ),
					label
				),
			} );
			if ( error.localSiteId && isDialogOpen() ) {
				await navigate( { to: '/sites/$siteId', params: { siteId: error.localSiteId } } );
			}
		}
	};
}

/**
 * Adds a remote site the agent can work on directly, with no local copy, and opens a new chat on
 * it. Undefined when the provider's site can't be worked on that way, or the host makes no chats
 * that do.
 */
export function useWorkOnSiteLive(
	provider: SitesProviderId | undefined,
	remote: ProviderSites[ SitesProviderId ] | undefined
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	if (
		! provider ||
		! remote ||
		! getProviderSites( provider ).live?.( remote ) ||
		! connector.capabilities.remoteChats
	) {
		return undefined;
	}
	return async () => {
		await connector.addRemoteSite( provider, remote );
		await invalidateAddedSites( queryClient, provider );
		await navigate( {
			to: '/sites/$siteId/new',
			params: { siteId: formatRemoteSite( provider, remote.id ) },
		} );
	};
}
