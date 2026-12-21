import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { Button, NotificationDot, Popover } from '@studio/ds';
import { ClockAlertIcon, GlobeIcon } from '@studio/ds/icons';
import { useOffline } from '@studio/ds/hooks';
import { getProvider, getProviderSites, parseRemoteSite } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useConnector } from '@/data/core';
import {
	describePreviewExpiry,
	isPreviewExpired,
	PREVIEW_EXPIRATION_URL,
} from '@/data/live-preview';
import { getLiveSiteDomain } from '@/data/queries/use-live-sites';
import { getEnvironmentLabel } from '@/data/site-environment';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useAccountSites } from '@/data/queries/use-remote-sites';
import { useSiteVisibility } from '@/data/queries/use-site-visibility';
import { CopyButton } from '@/features/clipboard';
import { HostedSiteMenuItems, SiteAddressActionsMenu } from './destination-actions-menu';
import { DestinationRow } from './destination-row';
import {
	getPreviewLaunchLabel,
	HostedAccessControl,
	PreviewAccessControl,
} from './hosted-access-control';
import { HostedSiteRows } from './hosted-site-rows';
import { PreviewExpiryHelp } from './preview-expiry';
import { SiteAddressRow } from './site-address-row';
import { PublishTrigger, SiteDeliveryPanel, SiteDeliveryTrigger } from './site-delivery-panel';
import { SiteDeliveryStep } from './site-delivery-step';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

function getPreviewLaunchUrl( site: SiteDetails ) {
	const preview = site.liveRemote?.site.preview;
	return preview && ! isPreviewExpired( preview ) ? preview.launchUrl : undefined;
}

export function PreviewSiteSummary( {
	site,
	publishPanel = false,
}: {
	site: SiteDetails;
	publishPanel?: boolean;
} ) {
	const connector = useConnector();
	const [ publicSelected, setPublicSelected ] = useState( false );
	const [ failure, setFailure ] = useState< string >();
	const offline = useOffline();
	if ( ! site.liveRemote?.site.preview ) return null;
	const preview = site.liveRemote.site.preview;
	const url = preview.shareUrl ?? site.url;
	const hostname = getLiveSiteDomain( site ) || getLiveSiteDomain( { url } );
	const expired = isPreviewExpired( preview );
	const expiry = describePreviewExpiry( preview );
	const launchUrl = getPreviewLaunchUrl( site );
	const openCheckout = async () => {
		if ( ! launchUrl ) return;
		setFailure( undefined );
		try {
			await connector.openExternalUrl( launchUrl );
			setPublicSelected( false );
		} catch ( error ) {
			setFailure(
				getErrorMessage( error ) ?? __( 'Could not open the setup page. Please try again.' )
			);
		}
	};
	return (
		<>
			<div className={ styles.publishRows }>
				{ url && ! expired ? (
					<SiteAddressRow
						preview
						url={ url }
						hostname={ hostname }
						label={ getRemoteSiteName( site ) }
					>
						<CopyButton text={ url } label={ __( 'Copy link' ) } tooltipLabel={ __( 'Copy' ) } />
					</SiteAddressRow>
				) : (
					<div className={ styles.publishedStatusRow }>
						<GlobeIcon />
						<span className={ clsx( styles.publishedStatusLabel, styles.previewHostname ) }>
							{ hostname }
						</span>
					</div>
				) }
				{ publishPanel && launchUrl && (
					<PreviewAccessControl
						publicSelected={ publicSelected }
						readOnly={ false }
						disabled={ offline }
						onPublicSelectedChange={ ( next ) => {
							setPublicSelected( next );
							setFailure( undefined );
						} }
					/>
				) }
				{ expiry && (
					<DestinationRow
						render={
							<a href={ PREVIEW_EXPIRATION_URL } target="_blank" rel="noopener noreferrer" />
						}
						nativeButton={ false }
						role="link"
						icon={ <ClockAlertIcon /> }
						label={ expiry }
						aria-description={ __( 'Preview expiration' ) }
						onClick={ ( event ) => {
							event.preventDefault();
							void connector.openExternalUrl( PREVIEW_EXPIRATION_URL );
						} }
					/>
				) }
			</div>
			{ launchUrl && (
				<div className={ styles.shareFooter } data-control-size="lg">
					<Button variant="accent" disabled={ publishPanel && offline } onClick={ openCheckout }>
						{ publishPanel
							? getPreviewLaunchLabel( getProvider( site.liveRemote.provider ).label )
							: __( 'Choose a plan and launch' ) }
					</Button>
				</div>
			) }
			{ failure && (
				<p role="alert" className={ styles.footerStatus }>
					{ failure }
				</p>
			) }
		</>
	);
}

export function LiveSiteStatus( { site }: { site: SiteDetails } ) {
	const [ open, setOpen ] = useState( false );
	const { provider, identifier } = parseRemoteSite( site.id );
	// A site that isn't launched yet.
	const preview = site.liveRemote?.site.preview;
	const account = useAccountSites( provider, { enabled: open } );
	const remote = account.data?.find( ( item ) => String( item.id ) === identifier );
	const managesVisibility = !! (
		! preview &&
		remote &&
		getProviderSites( provider ).visibility?.manage( remote )
	);
	const visibility = useSiteVisibility( provider, remote?.id, open && managesVisibility );
	const offline = useOffline();
	const url = preview?.shareUrl ?? visibility.query.data?.url ?? remote?.url ?? site.url;
	if ( ! url ) return null;
	const hostedSite = remote && { ...remote, url };
	const environment = getEnvironmentLabel( site.liveRemote?.site );
	const triggerLabel = environment ?? __( 'Live site status' );
	const title = environment ?? __( 'Live site' );
	return (
		<Popover.Root open={ open } onOpenChange={ setOpen }>
			{ getPreviewLaunchUrl( site ) ? (
				<PublishTrigger />
			) : (
				<SiteDeliveryTrigger
					tooltip={ triggerLabel }
					button={
						<Button variant="outline" aria-label={ triggerLabel }>
							{ ! environment && (
								<span className={ styles.liveDot }>
									<NotificationDot position="inline" tone="current" size="md" />
								</span>
							) }
							{ environment ?? __( 'Live' ) }
						</Button>
					}
				/>
			) }
			<SiteDeliveryPanel label={ title }>
				<SiteDeliveryStep title={ title }>
					{ preview ? (
						<PreviewSiteSummary site={ site } publishPanel />
					) : (
						<div className={ styles.publishRows }>
							<SiteAddressRow
								live
								url={ url }
								hostname={ getLiveSiteDomain( { url } ) || url }
								label={ getRemoteSiteName( site ) }
							>
								{ hostedSite && (
									<SiteAddressActionsMenu label={ __( 'Site actions' ) }>
										<HostedSiteMenuItems provider={ provider } site={ hostedSite } url={ url } />
									</SiteAddressActionsMenu>
								) }
							</SiteAddressRow>
							{ hostedSite && managesVisibility && (
								<HostedAccessControl
									provider={ provider }
									site={ hostedSite }
									state={ visibility }
									disabled={ offline }
								/>
							) }
							{ hostedSite && (
								<HostedSiteRows provider={ provider } site={ hostedSite } disabled={ offline } />
							) }
						</div>
					) }
					<p className={ styles.footerNote }>
						{ preview ? (
							<PreviewExpiryHelp expired={ isPreviewExpired( preview ) } />
						) : environment ? (
							__( 'Changes go to this site right away.' )
						) : (
							__( 'Changes go to the live site right away.' )
						) }
					</p>
				</SiteDeliveryStep>
			</SiteDeliveryPanel>
		</Popover.Root>
	);
}
