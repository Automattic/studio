import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import {
	Alert,
	AlertActions,
	AlertDescription,
	AlertTitle,
	Badge,
	Empty,
	Button,
	Spinner,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { type ProviderSites, type SitesProviderId } from '@studio/providers';
import { __, _x, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useAccountSites } from '@/data/queries/use-remote-sites';
import { AccountPrompt } from '@/features/account';
import {
	ConnectSiteForm,
	RemoteSiteCard as SiteCard,
	RemoteSitePicker,
	RemoteSitePickerSkeleton,
} from '@/features/remote-site-picker';
import { pendingRemoteSiteSlot } from '@/features/sites/pending-remote-site';
import styles from './connect-panel.module.css';
import { presentRemoteSites, type ConnectSiteGroup } from './site-presentation';
import type { SyncSite } from '@/data/core';

const createWpcomSiteUrl = new URL( 'https://wordpress.com/setup/new-hosted-site' );
createWpcomSiteUrl.searchParams.set( 'ref', 'studio' );
createWpcomSiteUrl.searchParams.set( 'section', 'studio-sync' );
createWpcomSiteUrl.searchParams.set( 'showDomainStep', 'true' );

function getEnvironmentLabel( site: SyncSite ): string | undefined {
	if ( site.isPressable && site.environmentType === 'development' ) {
		return __( 'Development' );
	}
	if ( site.isStaging || ( site.isPressable && site.environmentType === 'staging' ) ) {
		return __( 'Staging' );
	}
}

function getSiteStatus( site: SyncSite, group: ConnectSiteGroup ): string {
	if ( group === 'needs-transfer' ) {
		return __( 'WordPress.com hosting features are required.' );
	}
	if ( group === 'needs-upgrade' ) {
		return __( 'A supported WordPress.com plan is required.' );
	}
	if ( site.syncSupport === 'missing-permissions' ) {
		return __( 'You don’t have permission to manage this site.' );
	}
	if ( site.syncSupport === 'deleted' ) return __( 'This site has been deleted.' );
	return __( 'This site does not support pulling into WordPress Studio.' );
}

function RemoteSiteCard( {
	site,
	onSelect,
}: {
	site: SyncSite;
	onSelect: ( site: SyncSite ) => void;
} ) {
	const environmentLabel = getEnvironmentLabel( site );

	return (
		<SiteCard
			name={ getRemoteSiteName( site ) }
			url={ site.url }
			onSelect={ () => onSelect( site ) }
			plain
			trailing={
				( site.isPressable || environmentLabel ) && (
					<>
						{ site.isPressable && (
							<Badge size="xs" variant="secondary">
								{ _x( 'Pressable', 'hosting provider name' ) }
							</Badge>
						) }
						{ environmentLabel && (
							<Badge size="xs" variant="secondary">
								{ environmentLabel }
							</Badge>
						) }
					</>
				)
			}
		/>
	);
}

export function SshConnectPanel( {
	description,
	onConnect,
}: {
	description?: string;
	onConnect: ( site: ProviderSites[ SitesProviderId ] ) => Promise< void > | void;
} ) {
	const form = useRef< HTMLDivElement | null >( null );
	const focusForm = useCallback( ( container: HTMLDivElement | null ) => {
		form.current = container;
		container
			?.querySelector< HTMLElement >( '[role="combobox"]' )
			?.focus( { preventScroll: true } );
	}, [] );

	return (
		<div className={ styles.sshPage } ref={ focusForm }>
			<ConnectSiteForm
				provider="ssh"
				description={ description }
				onSite={ ( site ) => {
					if ( form.current ) return onConnect( site );
				} }
			/>
		</div>
	);
}

export function ConnectPanel( {
	onConnect,
	ssh,
	query,
	onQueryChange,
}: {
	onConnect: ( provider: SitesProviderId, site: ProviderSites[ SitesProviderId ] ) => void;
	ssh?: boolean;
	query: string;
	onQueryChange: ( query: string ) => void;
} ) {
	if ( ssh ) {
		return <SshConnectPanel onConnect={ ( site ) => onConnect( 'ssh', site ) } />;
	}

	return (
		<div className={ styles.page }>
			<WpcomSites
				onConnect={ ( site ) => onConnect( 'wpcom', site ) }
				query={ query }
				onQueryChange={ onQueryChange }
			/>
		</div>
	);
}

function WpcomSites( {
	onConnect,
	query,
	onQueryChange,
}: {
	onConnect: ( site: SyncSite ) => void;
	query: string;
	onQueryChange: ( query: string ) => void;
} ) {
	const connector = useConnector();
	const { data: user, isLoading: isAuthLoading } = useAuthUser();
	const isOffline = useOffline();
	const remoteSites = useAccountSites( 'wpcom', {
		enabled: !! user && ! isOffline,
	} );
	const presentedSites = useMemo(
		() => presentRemoteSites( remoteSites.data ?? [] ),
		[ remoteSites.data ]
	);
	const connectableSites = presentedSites.filter( ( entry ) => entry.group === 'available' );
	const hasAccountSites = !! remoteSites.data?.length;
	const isLoadingSites = remoteSites.isLoading;
	const loadError = remoteSites.error;
	const isLoaded = ! isOffline && ! isLoadingSites && ! loadError;

	// A `pull-site` link goes straight to setting up the local copy of its site.
	const pendingRemote = useSyncExternalStore(
		pendingRemoteSiteSlot.subscribe,
		pendingRemoteSiteSlot.getSnapshot
	);
	useEffect( () => {
		if ( ! pendingRemote || ! remoteSites.data ) {
			return;
		}
		pendingRemoteSiteSlot.clear( pendingRemote );
		const entry = presentedSites.find( ( { site } ) => site.id === pendingRemote.remoteSiteId );
		if ( entry?.group === 'available' ) {
			onConnect( entry.site );
		} else if ( entry ) {
			toast.error(
				sprintf(
					/* translators: %s: the name of the remote site. */
					__( 'Couldn’t connect %s' ),
					getRemoteSiteName( entry.site )
				),
				{ description: getSiteStatus( entry.site, entry.group ) }
			);
		} else {
			toast.error( __( "This site isn't one of your WordPress.com or Pressable sites." ) );
		}
	}, [ pendingRemote, remoteSites.data, presentedSites, onConnect ] );

	const retry = useCallback( () => {
		void remoteSites.refetch();
	}, [ remoteSites ] );

	if ( isAuthLoading ) {
		return (
			<Spinner className={ styles.accountSpinner } aria-label={ __( 'Checking your account…' ) } />
		);
	}

	if ( ! user ) {
		return (
			<Empty>
				<AccountPrompt
					flush
					title={ __( 'Connect your WordPress' ) }
					description={ __(
						'Bring an existing WordPress.com or Pressable site into WordPress Studio.'
					) }
					source="add_site"
					analytics={ { placement: 'add_site_connect', intent: 'connect_site' } }
				/>
			</Empty>
		);
	}

	return (
		<>
			{ ! isOffline && isLoadingSites && (
				<RemoteSitePickerSkeleton plain label={ __( 'Loading your sites…' ) } />
			) }

			{ isOffline && (
				<div className={ styles.state } role="status">
					<h2>{ __( "You're offline" ) }</h2>
					<p>{ __( 'Reconnect to load your WordPress.com and Pressable sites.' ) }</p>
				</div>
			) }

			{ ! isOffline && ! isLoadingSites && loadError && (
				<Alert variant="destructive">
					<AlertTitle>{ __( "We couldn't load your sites" ) }</AlertTitle>
					<AlertDescription>{ __( 'Check your connection and try again.' ) }</AlertDescription>
					<AlertActions>
						<Button loading={ remoteSites.isFetching } onClick={ retry }>
							{ __( 'Retry' ) }
						</Button>
					</AlertActions>
				</Alert>
			) }

			{ isLoaded && ! hasAccountSites && (
				<div className={ styles.state }>
					<h2>{ __( 'No sites found' ) }</h2>
					<p>{ __( 'This account has no WordPress.com or Pressable sites to show.' ) }</p>
					<Button
						type="button"
						variant="inline-accent"
						onClick={ () => {
							// `section=studio-sync`, no `autoOpenPush` — a create, not a publish.
							void connector.trackEvent( TRACKS_EVENTS.SYNC_CREATE_SITE );
							void connector.openExternalUrl( createWpcomSiteUrl.toString() );
						} }
					>
						{ __( 'Create a WordPress.com site' ) }
						<ExternalLinkIcon data-icon="inline-end" />
					</Button>
				</div>
			) }

			{ isLoaded && hasAccountSites && (
				<RemoteSitePicker
					items={ connectableSites }
					getKey={ ( { site } ) => site.id }
					getSearchText={ ( { site } ) =>
						[
							site.name,
							site.url,
							site.isPressable ? 'Pressable' : 'WordPress.com',
							site.environmentType,
							getEnvironmentLabel( site ),
						]
							.filter( Boolean )
							.join( ' ' )
					}
					renderItem={ ( { site } ) => <RemoteSiteCard site={ site } onSelect={ onConnect } /> }
					refreshing={ remoteSites.isFetching }
					onRefresh={ retry }
					connect={ {
						query,
						onQueryChange,
						empty: (
							<div role="status" className={ styles.state }>
								<h2>{ __( 'No sites available to connect' ) }</h2>
							</div>
						),
					} }
				/>
			) }
		</>
	);
}
