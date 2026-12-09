import { getLocalizedLink } from '@studio/common/lib/docs-links';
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
	Tabs,
	TabsList,
	TabsScopeIndicator,
	TabsTrigger,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ExternalLinkIcon } from '@studio/ds/icons';
import {
	getProvider,
	getProviderSites,
	type ProviderSites,
	type SitesProviderId,
} from '@studio/providers';
import { __, _x, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useSiteAgentAvailable } from '@/data/live-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useAccountSites, useSitesProviders } from '@/data/queries/use-remote-sites';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { AccountPrompt, ProviderBetaBadge } from '@/features/account';
import {
	ConnectSiteForm,
	RemoteSiteCard as SiteCard,
	RemoteSitePicker,
	RemoteSitePickerSkeleton,
} from '@/features/remote-site-picker';
import { pendingRemoteSiteSlot } from '@/features/sites/pending-remote-site';
import styles from './connect-panel.module.css';
import { presentRemoteSites, type ConnectSiteGroup } from './site-presentation';
import dialogStyles from './style.module.css';
import type { SyncSite } from '@/data/core';

const createWpcomSiteUrl = new URL( 'https://wordpress.com/setup/new-hosted-site' );
createWpcomSiteUrl.searchParams.set( 'ref', 'studio' );
createWpcomSiteUrl.searchParams.set( 'section', 'studio-sync' );
createWpcomSiteUrl.searchParams.set( 'showDomainStep', 'true' );

function getEnvironmentLabel( site: SyncSite ): string {
	if ( site.isPressable && site.environmentType === 'development' ) return __( 'Development' );
	if ( site.isPressable && site.environmentType === 'staging' ) return __( 'Staging' );
	if ( site.isStaging ) return __( 'Staging' );
	return __( 'Production' );
}

function getEnvironmentVariant( site: SyncSite ) {
	return site.isStaging ||
		( site.isPressable &&
			( site.environmentType === 'development' || site.environmentType === 'staging' ) )
		? 'accent'
		: 'secondary';
}

function getSiteStatus( site: SyncSite, group: ConnectSiteGroup ): string {
	if ( group === 'needs-transfer' ) {
		return __( 'Enable hosting features on WordPress.com before connecting this site.' );
	}
	if ( group === 'needs-upgrade' ) {
		return __( 'Upgrade this site to a supported plan before connecting it.' );
	}
	if ( site.syncSupport === 'missing-permissions' ) {
		return __( "Your account doesn't have permission to manage this site." );
	}
	if ( site.syncSupport === 'deleted' ) return __( 'This site has been deleted.' );
	return __( 'This site does not support pulling into WordPress Studio.' );
}

// Experimental: work on the site live through its own agent instead of pulling a copy. Offered only
// when WordPress.com says this user can, which today means an Automattician on a site with an
// agent runtime.
function WorkLiveAction( { site, onWorkLive }: { site: SyncSite; onWorkLive: () => void } ) {
	if ( ! useSiteAgentAvailable( site.id ) ) return null;
	return (
		<Button
			type="button"
			variant="inline-accent"
			className={ styles.siteAction }
			onClick={ onWorkLive }
		>
			{ __( 'Work on it live' ) }
		</Button>
	);
}

function RemoteSiteCard( {
	site,
	group,
	onSelect,
	onWorkLive,
}: ReturnType< typeof presentRemoteSites >[ number ] & {
	onSelect: ( site: SyncSite ) => void;
	onWorkLive?: ( site: SyncSite ) => void;
} ) {
	const connector = useConnector();
	const isAvailable = group === 'available';
	const siteName = getRemoteSiteName( site );
	const providerLabel = site.isPressable
		? _x( 'Pressable', 'hosting provider name' )
		: _x( 'WP.com', 'hosting provider name' );
	const environmentLabel = getEnvironmentLabel( site );
	const siteStatus = isAvailable ? '' : getSiteStatus( site, group );

	return (
		<SiteCard
			name={ siteName }
			url={ site.url }
			disabled={ ! isAvailable }
			onSelect={ () => onSelect( site ) }
			badges={
				<>
					<Badge variant="muted">{ providerLabel }</Badge>
					<Badge variant={ getEnvironmentVariant( site ) }>{ environmentLabel }</Badge>
				</>
			}
		>
			{ siteStatus && <p className={ styles.siteStatus }>{ siteStatus }</p> }
			{ onWorkLive && isAvailable && ! site.isPressable && (
				<WorkLiveAction site={ site } onWorkLive={ () => onWorkLive( site ) } />
			) }
			{ group === 'needs-transfer' && (
				<Button
					type="button"
					variant="inline-accent"
					className={ styles.siteAction }
					onClick={ () =>
						void connector.openExternalUrl( `https://wordpress.com/hosting-features/${ site.id }` )
					}
				>
					{ __( 'Enable hosting features' ) }
					<ExternalLinkIcon data-icon="inline-end" />
				</Button>
			) }
			{ group === 'needs-upgrade' && (
				<Button
					type="button"
					variant="inline-accent"
					className={ styles.siteAction }
					onClick={ () =>
						void connector.openExternalUrl( `https://wordpress.com/plans/${ site.id }` )
					}
				>
					{ __( 'View plans' ) }
					<ExternalLinkIcon data-icon="inline-end" />
				</Button>
			) }
		</SiteCard>
	);
}

// The sites the user can create a local copy of: from each provider that pulls.
export function ConnectPanel( {
	onConnect,
	onWorkLive,
}: {
	onConnect: ( provider: SitesProviderId, site: ProviderSites[ SitesProviderId ] ) => void;
	onWorkLive?: ( site: SyncSite ) => void;
} ) {
	const providers = useSitesProviders( 'pull' );
	const [ provider, setProvider ] = useState( providers[ 0 ] );

	return (
		<div className={ styles.page }>
			{ providers.length > 1 && (
				<Tabs value={ provider } onValueChange={ setProvider }>
					<TabsList variant="scope" aria-label={ __( 'Where the site is hosted' ) }>
						{ providers.map( ( id ) => (
							<TabsTrigger key={ id } value={ id }>
								{ getProvider( id ).label }
								<ProviderBetaBadge provider={ id } />
							</TabsTrigger>
						) ) }
						<TabsScopeIndicator />
					</TabsList>
				</Tabs>
			) }
			{ getProviderSites( provider ).connect ? (
				<ConnectSiteForm
					key={ provider }
					provider={ provider }
					onSite={ ( site ) => onConnect( provider, site ) }
				/>
			) : (
				<WpcomSites
					onConnect={ ( site ) => onConnect( 'wpcom', site ) }
					onWorkLive={ onWorkLive }
				/>
			) }
		</div>
	);
}

function WpcomSites( {
	onConnect,
	onWorkLive,
}: {
	onConnect: ( site: SyncSite ) => void;
	onWorkLive?: ( site: SyncSite ) => void;
} ) {
	const connector = useConnector();
	const { data: user, isLoading: isAuthLoading } = useAuthUser();
	const locale = useUserLocale();
	const isOffline = useOffline();
	const remoteSites = useAccountSites( 'wpcom', {
		enabled: !! user && ! isOffline,
	} );
	const presentedSites = useMemo(
		() => presentRemoteSites( remoteSites.data ?? [] ),
		[ remoteSites.data ]
	);
	const isLoadingSites = remoteSites.isLoading;
	const loadError = remoteSites.error;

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
			<div className={ dialogStyles.loading }>
				<Spinner aria-label={ __( 'Checking your account…' ) } />
			</div>
		);
	}

	if ( ! isAuthLoading && ! user ) {
		return (
			<Empty>
				<AccountPrompt
					flush
					title={ __( 'Connect your WordPress' ) }
					description={ __(
						'Create an account or log in to connect your WordPress.com or Pressable sites.'
					) }
					source="add_site"
					analytics={ { placement: 'add_site_connect', intent: 'connect_site' } }
				/>
			</Empty>
		);
	}

	return (
		<>
			<p className={ styles.intro }>
				{ __( 'Select a WordPress.com or Pressable site to bring into your WordPress Studio.' ) }
			</p>

			{ user && ! isOffline && isLoadingSites && (
				<RemoteSitePickerSkeleton label={ __( 'Loading your sites…' ) } />
			) }

			{ user && isOffline && (
				<div className={ styles.state } role="status">
					<h2>{ __( "You're offline" ) }</h2>
					<p>{ __( 'Reconnect to load your WordPress.com and Pressable sites.' ) }</p>
				</div>
			) }

			{ user && ! isOffline && ! isLoadingSites && loadError && (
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

			{ user && ! isOffline && ! isLoadingSites && ! loadError && presentedSites.length === 0 && (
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

			{ user && ! isOffline && ! isLoadingSites && ! loadError && presentedSites.length > 0 && (
				<RemoteSitePicker
					items={ presentedSites }
					getKey={ ( { site } ) => site.id }
					getSearchText={ ( { site } ) =>
						[
							site.name,
							site.url,
							site.isPressable ? 'Pressable' : 'WordPress.com',
							site.environmentType,
						]
							.filter( Boolean )
							.join( ' ' )
					}
					isAvailable={ ( entry ) => entry.group === 'available' }
					renderItem={ ( entry ) => (
						<RemoteSiteCard { ...entry } onSelect={ onConnect } onWorkLive={ onWorkLive } />
					) }
					refreshing={ remoteSites.isFetching }
					onRefresh={ retry }
					availableDescription={ __( 'Select a site to create its local copy.' ) }
					help={
						<Button
							type="button"
							variant="ghost"
							onClick={ () =>
								void connector.openExternalUrl(
									getLocalizedLink( locale, 'docsSyncSupportedSites' )
								)
							}
						>
							{ __( 'Supported sites' ) }
							<ExternalLinkIcon data-icon="inline-end" />
						</Button>
					}
				/>
			) }
		</>
	);
}
