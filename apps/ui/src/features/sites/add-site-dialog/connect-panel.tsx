import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import {
	ActionList,
	Alert,
	AlertDescription,
	AlertTitle,
	Badge,
	Empty,
	Button,
	Field,
	FieldDescription,
	FieldLabel,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Spinner,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import {
	ExternalLinkIcon,
	GlobeIcon,
	TerminalPromptIcon,
	TriangleAlertIcon,
} from '@studio/ds/icons';
import { getProviderSites, type ProviderSites, type SitesProviderId } from '@studio/providers';
import { __, _x, sprintf } from '@wordpress/i18n';
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useAccountSites } from '@/data/queries/use-remote-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import {
	canCreateLocalCopy,
	getEnvironmentLabel,
	getSiteType,
	siteIcons,
	siteAddress,
	getWorkRemoteLabel,
} from '@/data/site-environment';
import { useOpenSite } from '@/data/use-open-site';
import { AccountPrompt } from '@/features/account';
import { NoticeCard } from '@/features/notifications';
import { ConnectSiteForm, RemoteSiteCard, RemoteSitePicker } from '@/features/remote-site-picker';
import { pendingRemoteSiteSlot } from '@/features/sites/pending-remote-site';
import { getSiteUrl } from '../get-site-url';
import { useLocalCopies, useOpenHostedSite } from '../use-site-copies';
import styles from './connect-panel.module.css';
import { presentRemoteSites, type ConnectSiteGroup } from './site-presentation';
import type { SyncSite } from '@/data/core';

const createWpcomSiteUrl = new URL( 'https://wordpress.com/setup/new-hosted-site' );
createWpcomSiteUrl.searchParams.set( 'ref', 'studio' );
createWpcomSiteUrl.searchParams.set( 'section', 'studio-sync' );
createWpcomSiteUrl.searchParams.set( 'showDomainStep', 'true' );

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

type Remote = ProviderSites[ SitesProviderId ];
type SiteActions = {
	onPick?: () => void;
	onConnect: ( provider: SitesProviderId, site: Remote ) => void;
	placeNewSite?: ( id: string ) => void;
	isDialogOpen?: () => boolean;
};

function getChoices(
	provider: SitesProviderId,
	site: Remote,
	capabilities: ReturnType< typeof useConnector >[ 'capabilities' ],
	lookup: ReturnType< typeof useLocalCopies >
) {
	const { localMachine } = capabilities;
	const { byRemote, retry } = lookup;
	const loading = localMachine && lookup.loading;
	const error = localMachine && lookup.error;
	const copies = byRemote.get( site.id ) ?? [];
	const descriptor = getProviderSites( provider );
	const showLive = !! ( descriptor.live?.( site ) && ! descriptor.liveIssue?.( site ) );
	const existing = ! localMachine || error ? [] : copies;
	const setupLocal = localMachine && ! error && ! copies.length && canCreateLocalCopy( site );
	return { localMachine, existing, setupLocal, showLive, loading, error, retry };
}

function SiteChoices( {
	provider,
	site,
	onPick,
	onConnect,
	placeNewSite,
	save,
	isDialogOpen,
	options,
}: SiteActions & {
	provider: SitesProviderId;
	site: Remote;
	save?: boolean;
	options: ReturnType< typeof getChoices >;
} ) {
	const { existing, setupLocal, showLive, loading, error, retry } = options;
	const openSite = useOpenSite();
	const openHosted = useOpenHostedSite();
	const choices = useRef< HTMLDivElement >( null );
	const restoreRetryFocus = useCallback( ( notice: HTMLDivElement | null ) => {
		if ( ! notice ) return;
		return () => {
			if ( notice.contains( document.activeElement ) ) {
				queueMicrotask( () => choices.current?.querySelector( 'button' )?.focus() );
			}
		};
	}, [] );
	const [ opening, setOpening ] = useState( false );
	const SiteIcon = siteIcons[ getSiteType( site ) ];
	const multisite = 'multisite' in site && site.multisite;

	async function workOnServer() {
		onPick?.();
		setOpening( true );
		try {
			await openHosted( provider, site, {
				save,
				place: placeNewSite,
				isOpen: () => !! choices.current && ( isDialogOpen?.() ?? true ),
			} );
		} finally {
			setOpening( false );
		}
	}

	return (
		<div ref={ choices } className={ styles.choices }>
			{ error ? (
				<div ref={ restoreRetryFocus }>
					<NoticeCard
						variant="inline"
						notice={ {
							intent: 'error',
							title: __( 'Couldn’t check for local sites' ),
							action: { label: __( 'Retry' ), onClick: retry },
							actionPending: loading,
						} }
					/>
				</div>
			) : options.localMachine && ! loading && multisite && ! existing.length ? (
				<p className={ styles.detail }>
					{ __( 'WordPress Studio can’t pull a multisite network over SSH.' ) }
				</p>
			) : null }
			{ ( setupLocal || existing.length > 0 || showLive ) && (
				<ActionList.Root aria-label={ getRemoteSiteName( site ) }>
					{ existing.map( ( copy ) => (
						<ActionList.Item
							key={ copy.id }
							icon={ <GlobeIcon /> }
							label={
								existing.length === 1
									? __( 'Work locally' )
									: sprintf(
											/* translators: %s: local site name. */
											__( 'Work locally on %s' ),
											copy.name
									  )
							}
							description={ siteAddress( getSiteUrl( copy ) ) }
							onClick={ () => {
								onPick?.();
								openSite( copy );
							} }
							disabled={ opening || loading }
							aria-busy={ loading || undefined }
						/>
					) ) }
					{ setupLocal && (
						<ActionList.Item
							icon={ <GlobeIcon /> }
							label={ __( 'Work locally' ) }
							description={ __( 'Edit on your computer. Publish when you’re ready.' ) }
							onClick={ () => {
								onPick?.();
								onConnect( provider, site );
							} }
							disabled={ opening || loading }
							aria-busy={ loading || undefined }
						/>
					) }
					{ showLive && (
						<ActionList.Item
							icon={ <SiteIcon /> }
							label={ getWorkRemoteLabel( site ) }
							description={ sprintf(
								/* translators: %s: site address. */
								__( 'Edits apply directly to %s.' ),
								siteAddress( site.url )
							) }
							onClick={ workOnServer }
							loading={ opening }
						/>
					) }
				</ActionList.Root>
			) }
		</div>
	);
}

// Not an address, unlike the other choices.
const WHOLE_NETWORK = '*';

type NetworkSites = NonNullable< ProviderSites[ 'ssh' ][ 'networkSites' ] >;

// A network connects once, with all of its sites. When they belong to different people, one can be
// connected by itself.
function NetworkSitePicker( {
	sites,
	value,
	onPick,
}: {
	sites: NetworkSites;
	// The site's address, or nothing for the whole network.
	value?: string;
	onPick: ( site: string ) => Promise< void >;
} ) {
	const id = useId();
	const [ picked, setPicked ] = useState< string >();
	const [ error, setError ] = useState< string >();
	return (
		<Field>
			<FieldLabel htmlFor={ id }>{ __( 'What to connect' ) }</FieldLabel>
			<Select
				value={ picked ?? ( value || WHOLE_NETWORK ) }
				disabled={ picked !== undefined }
				onValueChange={ async ( next ) => {
					if ( next === null || next === ( value || WHOLE_NETWORK ) ) return;
					setPicked( next );
					setError( undefined );
					await onPick( next === WHOLE_NETWORK ? '' : next ).catch( ( failure ) =>
						setError( errorMessage( failure ) )
					);
					setPicked( undefined );
				} }
			>
				<SelectTrigger id={ id } fullWidth>
					<SelectValue>
						{ ( current: string ) =>
							sites.find( ( { address } ) => address === current )?.name ??
							__( 'The whole network' )
						}
					</SelectValue>
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={ WHOLE_NETWORK }>{ __( 'The whole network' ) }</SelectItem>
					{ sites.map( ( { name, address } ) => (
						<SelectItem key={ address } value={ address } description={ address }>
							{ name }
						</SelectItem>
					) ) }
				</SelectContent>
			</Select>
			<FieldDescription error={ error }>
				{ value
					? __( 'Only this site, with its own channels.' )
					: __( 'All of its sites share one set of channels.' ) }
			</FieldDescription>
		</Field>
	);
}

function SshConnectPanel( {
	resolved,
	onResolved,
	sshDraft,
	sshFromLink,
	...actions
}: PanelProps ) {
	const connector = useConnector();
	const { capabilities } = connector;
	const lookup = useLocalCopies( 'ssh', !! resolved );
	// Looking in another folder starts without the site picked from this one's network.
	const { site: pickedSite, ...folder } = sshDraft ?? {};
	const networkSites = resolved && 'networkSites' in resolved ? resolved.networkSites : undefined;
	const form = useRef< HTMLDivElement | null >( null );
	const focusForm = useCallback(
		( container: HTMLDivElement | null ) => {
			form.current = container;
			container
				?.querySelector< HTMLElement >( resolved ? 'h2' : '[role="combobox"]' )
				?.focus( { preventScroll: true } );
		},
		[ resolved ]
	);

	return (
		<div className={ styles.sshPage } ref={ focusForm }>
			{ sshFromLink && (
				<Alert variant="warning">
					<TriangleAlertIcon />
					<AlertTitle>{ __( 'A link filled in this form' ) }</AlertTitle>
					<AlertDescription>
						{ __(
							'Continue only if you trust where it came from. WordPress Studio signs in to this server with your SSH keys, and when you work on the site locally, its plugins and theme run on your computer.'
						) }
					</AlertDescription>
				</Alert>
			) }
			{ resolved ? (
				<>
					<div className={ styles.identity }>
						<h2 tabIndex={ -1 }>{ getRemoteSiteName( resolved ) }</h2>
						<span className={ styles.detail }>{ resolved.url }</span>
					</div>
					{ networkSites && (
						<NetworkSitePicker
							sites={ networkSites }
							value={ pickedSite }
							onPick={ async ( site ) => {
								const input = { ...sshDraft, site };
								const found = await connector.resolveRemoteSite( 'ssh', input );
								if ( form.current ) onResolved?.( found, input );
							} }
						/>
					) }
					<SiteChoices
						{ ...actions }
						provider="ssh"
						site={ resolved }
						options={ getChoices( 'ssh', resolved, capabilities, lookup ) }
						save
					/>
				</>
			) : (
				<ConnectSiteForm
					provider="ssh"
					description={ __( 'Find the WordPress site on your server, then choose where to work.' ) }
					findOnly
					key={ JSON.stringify( sshDraft ) }
					initialValues={ sshDraft && folder }
					onSite={ ( site, input ) => {
						if ( form.current ) onResolved?.( site, input );
					} }
				/>
			) }
		</div>
	);
}

type PanelProps = SiteActions & {
	ssh?: boolean;
	resolved?: Remote;
	sshDraft?: Record< string, string >;
	// A `connect-ssh-site` link filled in the SSH form.
	sshFromLink?: boolean;
	onResolved?: ( site: Remote, input: Record< string, string > ) => void;
	onUseSsh?: () => void;
	query: string;
	onQueryChange: ( query: string ) => void;
};
export function ConnectPanel( props: PanelProps ) {
	return props.ssh ? <SshConnectPanel { ...props } /> : <AccountSites { ...props } />;
}

// A query without cached sites goes back to pending during a retry.
function hasLoadError( query: ReturnType< typeof useAccountSites > ) {
	return query.isError || ( query.isPending && query.errorUpdateCount > 0 );
}

function AccountSites( { onUseSsh, query, onQueryChange, ...actions }: PanelProps ) {
	const { onConnect, onPick } = actions;
	const [ expanded, setExpanded ] = useState< string | number >();
	const connector = useConnector();
	const { data: user, isLoading: isAuthLoading } = useAuthUser();
	const isOffline = useOffline();
	const remoteSites = useAccountSites( 'wpcom', {
		enabled: !! user && ! isOffline,
	} );
	const showSsh = !! onUseSsh;
	const savedSsh = useAccountSites( 'ssh', { enabled: showSsh && ! isOffline } );
	const presentedSites = useMemo(
		() => presentRemoteSites( user ? remoteSites.data ?? [] : [] ),
		[ user, remoteSites.data ]
	);
	const wpcom = getProviderSites( 'wpcom' );
	const wpcomSites = presentedSites.filter(
		( { site, group } ) =>
			group === 'available' || ( wpcom.live?.( site ) && ! wpcom.liveIssue?.( site ) )
	);
	const items = [
		...wpcomSites.map( ( { site } ) => ( { provider: 'wpcom' as const, site } ) ),
		...( showSsh ? savedSsh.data ?? [] : [] ).map( ( site ) => ( {
			provider: 'ssh' as const,
			site,
		} ) ),
	];
	const lookups = {
		wpcom: useLocalCopies( 'wpcom', !! user && ! isOffline ),
		ssh: useLocalCopies( 'ssh', showSsh && ! isOffline && !! savedSsh.data?.length ),
	};
	const openSite = useOpenSite();
	const openHosted = useOpenHostedSite();
	const [ opening, setOpening ] = useState< string | number >();
	const panel = useRef< HTMLDivElement >( null );
	const failedLookup = items
		.map( ( { provider } ) => lookups[ provider ] )
		.find( ( lookup ) => lookup.error );
	const sshAction = onUseSsh && (
		<Button variant="outline" onClick={ onUseSsh }>
			<TerminalPromptIcon data-icon="inline-start" />
			{ __( 'Use SSH…' ) }
		</Button>
	);
	const hasAccountSites = presentedSites.length > 0 || items.length > 0;
	const isLoadingSites = remoteSites.isLoading || ( showSsh && savedSsh.isLoading );
	const wpcomFailed = !! user && hasLoadError( remoteSites );
	const sshFailed = showSsh && hasLoadError( savedSsh );
	const loadError = wpcomFailed || sshFailed;
	const retrying =
		( wpcomFailed && remoteSites.isFetching ) || ( sshFailed && savedSsh.isFetching );
	const showPicker = ! isOffline && ( hasAccountSites || isLoadingSites || loadError );
	const showSignIn = ! user && ! isOffline && ! isLoadingSites;

	// A `pull-site` link goes straight to setting up the local copy of its site.
	const pendingRemote = useSyncExternalStore(
		pendingRemoteSiteSlot.subscribe,
		pendingRemoteSiteSlot.getSnapshot
	);
	useEffect( () => {
		if ( ! pendingRemote || ! user || ! remoteSites.data ) {
			return;
		}
		pendingRemoteSiteSlot.clear( pendingRemote );
		const entry = presentedSites.find( ( { site } ) => site.id === pendingRemote.remoteSiteId );
		if ( entry?.group === 'available' ) {
			onPick?.();
			onConnect( 'wpcom', entry.site );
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
	}, [ pendingRemote, user, remoteSites.data, presentedSites, onConnect, onPick ] );

	function refresh( failedOnly = false ) {
		if ( ! failedOnly ) {
			if ( user ) void lookups.wpcom.refresh();
			if ( showSsh && savedSsh.data?.length ) void lookups.ssh.refresh();
		}
		if ( user && ( ! failedOnly || wpcomFailed ) ) void remoteSites.refetch();
		if ( showSsh && ( ! failedOnly || sshFailed ) ) void savedSsh.refetch();
	}

	if ( isAuthLoading && ! items.length ) {
		return (
			<Spinner className={ styles.accountSpinner } aria-label={ __( 'Checking your account…' ) } />
		);
	}

	const notice =
		! loadError && failedLookup ? (
			<NoticeCard
				variant="inline"
				notice={ {
					intent: 'error',
					title: __( 'Couldn’t check for local sites' ),
					action: { label: __( 'Retry' ), onClick: failedLookup.retry },
					actionPending: failedLookup.loading,
				} }
			/>
		) : (
			loadError && (
				<NoticeCard
					variant="inline"
					notice={ {
						intent: 'error',
						title:
							wpcomFailed && sshFailed
								? __( "We couldn't load your sites" )
								: wpcomFailed
								? __( 'Couldn’t load WordPress.com and Pressable sites' )
								: __( 'Couldn’t load saved SSH sites' ),
						action: { label: __( 'Retry' ), onClick: () => refresh( true ) },
						actionPending: retrying,
					} }
				/>
			)
		);

	const signIn = showSignIn && ! isAuthLoading && (
		<Empty>
			<AccountPrompt
				flush
				title={ __( 'Find your sites' ) }
				description={ __( 'Log in to see your WordPress.com and Pressable sites.' ) }
				source="add_site"
				onSkip={ ! showPicker ? onUseSsh : undefined }
				secondaryLabel={ __( 'Use SSH…' ) }
				analytics={ { placement: 'add_site_connect', intent: 'connect_site' } }
			/>
		</Empty>
	);

	return (
		<div ref={ panel } className={ styles.page }>
			{ ! showPicker && ! showSignIn && sshAction }
			{ isOffline && (
				<div className={ styles.state } role="status">
					<h2>{ __( "You're offline" ) }</h2>
					<p>{ __( 'Reconnect to load your WordPress.com and Pressable sites.' ) }</p>
				</div>
			) }

			{ user && ! isOffline && ! isLoadingSites && ! loadError && ! hasAccountSites && (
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

			{ showPicker && (
				<RemoteSitePicker
					items={ items }
					getKey={ ( { site } ) => site.id }
					getSearchText={ ( { site } ) =>
						[
							site.name,
							site.url,
							'isPressable' in site ? ( site.isPressable ? 'Pressable' : 'WordPress.com' ) : 'SSH',
							'environmentType' in site && site.environmentType,
							getEnvironmentLabel( site ),
						]
							.filter( Boolean )
							.join( ' ' )
					}
					renderItem={ ( { site, provider } ) => {
						const host =
							provider === 'ssh'
								? 'SSH'
								: site.isPressable
								? _x( 'Pressable', 'hosting provider name' )
								: undefined;
						const options = getChoices(
							provider,
							site,
							connector.capabilities,
							lookups[ provider ]
						);
						const { existing, setupLocal, showLive, loading } = options;
						const count = existing.length + Number( setupLocal ) + Number( showLive );
						const expandable = count > 1;
						const selected = expandable && site.id === expanded;
						const directLive = ! expandable && showLive;
						const environment =
							getEnvironmentLabel( site ) ?? ( directLive && ! loading ? __( 'Live' ) : undefined );

						async function select() {
							if ( ! expandable ) onPick?.();
							if ( expandable ) {
								setExpanded( selected ? undefined : site.id );
							} else if ( existing.length ) {
								openSite( existing[ 0 ] );
							} else if ( setupLocal ) {
								onConnect( provider, site );
							} else if ( directLive ) {
								setExpanded( undefined );
								setOpening( site.id );
								try {
									await openHosted( provider, site, {
										place: actions.placeNewSite,
										isOpen: () => !! panel.current && ( actions.isDialogOpen?.() ?? true ),
									} );
								} finally {
									setOpening( undefined );
								}
							}
						}
						return (
							<RemoteSiteCard
								plain
								site={ site }
								expanded={ expandable ? selected : undefined }
								disabled={ opening !== undefined || ! count || ( ! expandable && loading ) }
								onSelect={ select }
								trailing={
									opening === site.id ? (
										<Spinner aria-label={ __( 'Opening site…' ) } />
									) : (
										( host || environment ) && (
											<>
												{ host && <Badge size="xs">{ host }</Badge> }
												{ environment && <Badge size="xs">{ environment }</Badge> }
											</>
										)
									)
								}
							>
								{ selected && (
									<SiteChoices
										{ ...actions }
										options={ options }
										provider={ provider }
										site={ site }
									/>
								) }
							</RemoteSiteCard>
						);
					} }
					refreshing={ ! retrying && ( remoteSites.isFetching || savedSsh.isFetching ) }
					disabled={ retrying }
					onRefresh={ () => refresh() }
					connect={ {
						action: sshAction,
						description: items.some(
							( { provider, site } ) => getProviderSites( provider ).live?.( site )
						) && (
							<p className={ styles.detail }>
								{ __(
									'Working on a site live adds the WordPress Studio plugin to it, so the preview shows it signed in.'
								) }
							</p>
						),
						notice,
						loadingLabel:
							isLoadingSites && ! items.length && ! retrying
								? __( 'Loading your sites…' )
								: undefined,
						query,
						onQueryChange,
						empty: ! loadError && (
							<div role="status" className={ styles.state }>
								<h2>{ __( 'No sites available to connect' ) }</h2>
							</div>
						),
					} }
				/>
			) }
			{ signIn }
		</div>
	);
}
