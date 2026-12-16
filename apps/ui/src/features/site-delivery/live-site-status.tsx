import { Button, NotificationDot, Popover } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { getProviderSites, parseRemoteSite } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useConnector } from '@/data/core';
import { describePreviewExpiry } from '@/data/live-preview';
import { getLiveSiteDomain } from '@/data/queries/use-live-sites';
import { getEnvironmentLabel } from '@/data/site-environment';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useAccountSites } from '@/data/queries/use-remote-sites';
import { useSiteVisibility } from '@/data/queries/use-site-visibility';
import { HostedSiteMenuItems, SiteAddressActionsMenu } from './destination-actions-menu';
import { HostedAccessControl } from './hosted-access-control';
import { HostedSiteRows } from './hosted-site-rows';
import { SiteAddressRow } from './site-address-row';
import { SiteDeliveryPanel, SiteDeliveryTrigger } from './site-delivery-panel';
import { SiteDeliveryStep } from './site-delivery-step';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

export function LiveSiteStatus( { site }: { site: SiteDetails } ) {
	const connector = useConnector();
	const [ open, setOpen ] = useState( false );
	const { provider, identifier } = parseRemoteSite( site.id );
	// A site that isn't launched yet.
	const preview = site.liveRemote?.site.preview;
	const launchUrl = preview && ! preview.expired ? preview.launchUrl : undefined;
	const expiry = preview && describePreviewExpiry( preview );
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
			<SiteDeliveryTrigger
				tooltip={ triggerLabel }
				button={
					<Button variant="outline" aria-label={ triggerLabel }>
						{ ! environment && (
							<span className={ styles.liveDot }>
								<NotificationDot position="inline" tone="current" size="md" />
							</span>
						) }
						{ preview && expiry
							? sprintf(
									/* translators: %s: when the preview expires. */ __( 'Preview · %s' ),
									expiry
							  )
							: environment ?? __( 'Live' ) }
					</Button>
				}
			/>
			<SiteDeliveryPanel label={ title }>
				<SiteDeliveryStep title={ title }>
					<div className={ styles.publishRows }>
						<SiteAddressRow
							live={ ! preview }
							preview={ !! preview }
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
						{ hostedSite && ! preview && (
							<HostedSiteRows provider={ provider } site={ hostedSite } disabled={ offline } />
						) }
					</div>
					{ launchUrl && (
						<Button variant="accent" onClick={ () => void connector.openExternalUrl( launchUrl ) }>
							{ __( 'Launch site' ) }
						</Button>
					) }
					<p className={ styles.footerNote }>
						{ preview
							? preview.expired
								? __( 'WordPress.com no longer keeps this site. Its chats stay readable.' )
								: __(
										'The site is private, and WordPress.com keeps it for a limited time. Launch it to keep it and choose its address.'
								  )
							: environment
							? __( 'Changes go to this site right away.' )
							: __( 'Changes go to the live site right away.' ) }
					</p>
				</SiteDeliveryStep>
			</SiteDeliveryPanel>
		</Popover.Root>
	);
}
