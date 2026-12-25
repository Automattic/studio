import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { classifySyncFailure } from '@studio/common/lib/sync/classify-sync-failure';
import { getSyncSiteTracksProps } from '@studio/common/lib/sync/sync-type';
import { Badge, Button, Tabs, TabsList, TabsScopeIndicator, TabsTrigger } from '@studio/ds';
import { TerminalPromptIcon } from '@studio/ds/icons';
import {
	getProvider,
	getProviderSites,
	type ProviderSites,
	type SitesProviderId,
} from '@studio/providers';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useState, type ReactNode } from 'react';
import { useConnector } from '@/data/core';
import { remoteSitesQueryKey, usePickableSites } from '@/data/queries/use-remote-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { NoticeCard } from '@/features/notifications';
import {
	ConnectSiteForm,
	RemoteSitePicker,
	RemoteSiteCard,
	SiteIssueAction,
} from '@/features/remote-site-picker';
import styles from './existing-site-step.module.css';
import { ProviderLogo } from './provider-logo';
import { defaultPublishProvider } from './provider-picker';

type ExistingSite = { provider: SitesProviderId; site: ProviderSites[ SitesProviderId ] };

export const connectExistingSiteKey = ( siteId: string ) => [ 'connect-existing-site', siteId ];

function useConnectExistingSite(
	siteId: string,
	onConnected: ( provider: SitesProviderId, id: string | number ) => void
) {
	const connector = useConnector();
	const client = useQueryClient();
	return useMutation( {
		mutationKey: connectExistingSiteKey( siteId ),
		mutationFn: ( { provider, site }: ExistingSite ) =>
			connector.connectRemoteSite( provider, siteId, site ),
		onSuccess: async ( _, { provider, site } ) => {
			void connector.trackEvent(
				TRACKS_EVENTS.SYNC_CONNECT,
				{ success: true, num_of_sites: 1, ...getSyncSiteTracksProps( site, provider ) },
				siteId
			);
			await Promise.all( [
				client.invalidateQueries( { queryKey: remoteSitesQueryKey( provider, siteId ) } ),
				client.invalidateQueries( { queryKey: remoteSitesQueryKey( provider ) } ),
			] );
			onConnected( provider, site.id );
		},
		onError: ( error, { provider, site } ) => {
			void connector.trackEvent(
				TRACKS_EVENTS.SYNC_CONNECT,
				{
					success: false,
					...getSyncSiteTracksProps( site, provider ),
					failure_reason: classifySyncFailure( error ),
				},
				siteId
			);
		},
	} );
}

function ProviderSites( {
	provider,
	siteId,
	disabled,
	connect,
	action,
}: {
	provider: SitesProviderId;
	siteId: string;
	disabled: boolean;
	connect: ReturnType< typeof useConnectExistingSite >;
	action: ReactNode;
} ) {
	const [ query, setQuery ] = useState( '' );
	const descriptor = getProviderSites( provider );
	const sites = usePickableSites( provider );
	const items = sites.data.map( ( site ) => ( {
		site,
		details: descriptor.describe( site ).details,
		issue: descriptor.issue?.( site, 'push' ) ?? null,
	} ) );
	const failed = connect.error && connect.variables.provider === provider && connect.variables.site;
	const retry = failed
		? items.find( ( { site, issue } ) => ! issue && site.id === failed.id )
		: undefined;
	const notice = failed ? (
		<NoticeCard
			variant="inline"
			notice={ {
				intent: 'error',
				title: sprintf(
					/* translators: %s: the name of the remote site. */
					__( 'Couldn’t connect %s' ),
					getRemoteSiteName( failed )
				),
				description: connect.error?.message,
				action: retry && {
					label: __( 'Retry' ),
					onClick: () => connect.mutate( { provider, site: retry.site } ),
				},
			} }
		/>
	) : (
		sites.error && (
			<NoticeCard
				variant="inline"
				notice={ {
					intent: 'error',
					title: sprintf(
						/* translators: %s: hosting provider name. */
						__( 'Couldn’t load your %s sites.' ),
						getProvider( provider ).label
					),
					action: { label: __( 'Retry' ), onClick: sites.refetch },
					actionPending: sites.isFetching,
				} }
			/>
		)
	);

	return (
		<RemoteSitePicker
			items={ items }
			getKey={ ( { site } ) => site.id }
			getSearchText={ ( { site, details } ) =>
				[ site.name, site.url, ...details.map( ( detail ) => detail.value ) ].join( ' ' )
			}
			isAvailable={ ( { issue } ) => ! issue }
			refreshing={ sites.isFetching }
			disabled={ connect.isPending }
			onRefresh={ sites.refetch }
			query={ query }
			onQueryChange={ setQuery }
			action={ action }
			notice={ notice }
			loadingLabel={ sites.isLoading ? __( 'Loading your sites…' ) : undefined }
			empty={ ! sites.error && <p role="status">{ __( 'No existing sites.' ) }</p> }
			renderItem={ ( { site, details, issue } ) => (
				<RemoteSiteCard
					site={ site }
					fallback={ <ProviderLogo provider={ provider } compact /> }
					disabled={ connect.isPending || sites.isFetching || !! issue }
					onSelect={ () => connect.mutate( { provider, site } ) }
					trailing={ details.map( ( detail ) => (
						<Badge key={ detail.title } size="xs">
							{ detail.value }
						</Badge>
					) ) }
				>
					<div className={ styles.issue }>
						<SiteIssueAction
							provider={ provider }
							site={ site }
							issue={ issue }
							action={ issue ? descriptor.issueAction?.( site ) : undefined }
							disabled={ disabled || connect.isPending || sites.isFetching }
							localSiteId={ siteId }
						/>
					</div>
				</RemoteSiteCard>
			) }
		/>
	);
}

export function ExistingSiteStep( {
	providers,
	availableProviders,
	defaultProvider,
	siteId,
	disabled,
	onConnectProvider,
	onShowConnectForm,
	onConnected,
}: {
	providers: SitesProviderId[];
	availableProviders: SitesProviderId[];
	// The one whose sites show first; the last one used when not set.
	defaultProvider?: SitesProviderId;
	siteId: string;
	disabled: boolean;
	onConnectProvider: ( provider: SitesProviderId ) => void;
	// Opens a provider's `sites.connect` form; without it, the forms show here.
	onShowConnectForm?: ( provider: SitesProviderId ) => void;
	onConnected: ( provider: SitesProviderId, id: string | number ) => void;
} ) {
	const [ selected, setSelected ] = useState( defaultProvider );
	const connect = useConnectExistingSite( siteId, onConnected );
	// A provider whose sites the user connects with a form has no list to pick from.
	const listed = providers.filter( ( provider ) => ! getProviderSites( provider ).connect );
	const described = providers.filter( ( provider ) => getProviderSites( provider ).connect );
	const connectable = availableProviders.filter( ( provider ) => ! providers.includes( provider ) );
	const current =
		listed.find( ( provider ) => provider === selected ) ??
		defaultPublishProvider( listed ) ??
		listed[ 0 ];
	const formButtons =
		onShowConnectForm &&
		described.map( ( provider ) => (
			<Button
				key={ provider }
				variant="outline"
				disabled={ disabled || connect.isPending }
				onClick={ () => onShowConnectForm( provider ) }
			>
				{ provider === 'ssh' && <TerminalPromptIcon data-icon="inline-start" /> }
				{ sprintf(
					/* translators: %s: how to connect a site, such as "SSH". */
					__( 'Use %s…' ),
					getProvider( provider ).label
				) }
			</Button>
		) );

	return (
		<div className={ styles.body }>
			{ listed.length > 1 && (
				<Tabs
					value={ current }
					onValueChange={ ( provider: SitesProviderId ) => setSelected( provider ) }
				>
					<TabsList variant="scope" aria-label={ __( 'Hosting provider' ) }>
						{ listed.map( ( provider ) => (
							<TabsTrigger key={ provider } value={ provider } disabled={ connect.isPending }>
								{ getProvider( provider ).label }
							</TabsTrigger>
						) ) }
						<TabsScopeIndicator />
					</TabsList>
				</Tabs>
			) }
			{ current && (
				<ProviderSites
					key={ current }
					provider={ current }
					siteId={ siteId }
					disabled={ disabled }
					connect={ connect }
					action={ formButtons }
				/>
			) }
			{ ! current && connectable.length > 0 && (
				<>
					<p>{ __( 'Connect a provider to see your existing sites.' ) }</p>
					{ connectable.map( ( provider ) => (
						<Button
							key={ provider }
							disabled={ disabled }
							onClick={ () => onConnectProvider( provider ) }
						>
							{ sprintf(
								/* translators: %s: hosting provider name. */
								__( 'Connect to %s' ),
								getProvider( provider ).label
							) }
						</Button>
					) ) }
				</>
			) }
			{ ! current && formButtons }
			{ ! onShowConnectForm &&
				described.map( ( provider ) => (
					<ConnectSiteForm
						key={ provider }
						provider={ provider }
						siteId={ siteId }
						disabled={ disabled || connect.isPending }
						onSite={ ( site ) => connect.mutateAsync( { provider, site } ) }
					/>
				) ) }
		</div>
	);
}
