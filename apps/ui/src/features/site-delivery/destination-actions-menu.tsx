import { IconButton, Menu } from '@studio/ds';
import {
	DownloadIcon,
	EllipsisVerticalIcon,
	ExternalLinkIcon,
	TrashIcon,
	UnlinkIcon,
} from '@studio/ds/icons';
import { getProviderSites } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { History } from 'lucide-react';
import { useConnector, type Snapshot } from '@/data/core';
import { trackPreviewLink } from '@/data/preview-link-tracks';
import { CopyLinkMenuItem } from '@/features/clipboard';
import type { PublishTarget } from './use-publish-targets';
import type { RemoteSite, SitesProviderId } from '@studio/providers';
import type { ComponentProps, ReactNode, Ref } from 'react';

function PublishMenuItem( {
	icon,
	label,
	...props
}: Pick< ComponentProps< typeof Menu.Item >, 'disabled' | 'destructive' | 'onClick' > & {
	icon: ReactNode;
	label: string;
} ) {
	return (
		<Menu.Item { ...props }>
			{ icon }
			{ label }
		</Menu.Item>
	);
}

export function SiteAddressActionsMenu( {
	label,
	menuLabel = label,
	disabled,
	openingDialog,
	triggerRef,
	children,
}: {
	label: string;
	menuLabel?: string;
	disabled?: boolean;
	openingDialog?: boolean;
	triggerRef?: Ref< HTMLButtonElement >;
	children: ReactNode;
} ) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						ref={ triggerRef }
						variant="muted-ghost"
						icon={ <EllipsisVerticalIcon /> }
						label={ label }
						disabled={ disabled }
					/>
				}
			/>
			<Menu.Popup
				align="end"
				aria-label={ menuLabel }
				finalFocus={ openingDialog ? false : undefined }
			>
				{ children }
			</Menu.Popup>
		</Menu.Root>
	);
}

export function HostedSiteMenuItems( {
	provider,
	site,
	url,
}: {
	provider: SitesProviderId;
	site: RemoteSite;
	url: string;
} ) {
	const connector = useConnector();
	const hostingLinks = getProviderSites( provider ).describe( site ).links;
	return (
		<>
			<CopyLinkMenuItem url={ url } />
			{ hostingLinks.map( ( link ) => (
				<PublishMenuItem
					key={ link.url }
					icon={ <ExternalLinkIcon /> }
					label={ link.title }
					onClick={ () => void connector.openExternalUrl( link.url ) }
				/>
			) ) }
		</>
	);
}

export function DestinationActionsMenu( {
	selected,
	url,
	disabled,
	openingCheckout,
	openingDialog,
	triggerRef,
	onPullPreview,
	onDeletePreview,
	onServerCheckpoints,
	onDisconnect,
}: {
	selected: PublishTarget;
	url: string;
	disabled: boolean;
	openingCheckout: boolean;
	openingDialog: boolean;
	triggerRef: Ref< HTMLButtonElement >;
	onPullPreview?: () => void;
	onDeletePreview: ( snapshot: Snapshot ) => void;
	onServerCheckpoints: () => void;
	onDisconnect: () => void;
} ) {
	const connector = useConnector();
	const remote = selected.remote;
	const label = remote ? __( 'Site actions' ) : __( 'Preview actions' );
	return (
		<SiteAddressActionsMenu
			label={ label }
			menuLabel={ remote ? label : selected.label }
			disabled={ openingCheckout }
			openingDialog={ openingDialog }
			triggerRef={ triggerRef }
		>
			{ remote ? (
				<>
					<HostedSiteMenuItems provider={ selected.provider } site={ remote } url={ url } />
					{ connector.capabilities.serverCheckpoints &&
						getProviderSites( selected.provider ).serverCheckpoints?.( remote ) && (
							<PublishMenuItem
								icon={ <History /> }
								label={ __( 'Server checkpoints…' ) }
								onClick={ onServerCheckpoints }
							/>
						) }
					<Menu.Separator />
					<PublishMenuItem
						icon={ <UnlinkIcon /> }
						label={ __( 'Disconnect site…' ) }
						destructive
						disabled={ disabled }
						onClick={ onDisconnect }
					/>
				</>
			) : (
				<>
					<CopyLinkMenuItem
						url={ url }
						onCopy={ () => {
							if ( selected.snapshot ) {
								trackPreviewLink( connector, selected.snapshot, 'copy', 'publish_panel' );
							}
						} }
					/>
					{ onPullPreview && (
						<PublishMenuItem
							icon={ <DownloadIcon /> }
							label={ __( 'Pull from preview…' ) }
							disabled={ disabled }
							onClick={ onPullPreview }
						/>
					) }
					<Menu.Separator />
					<PublishMenuItem
						icon={ <TrashIcon /> }
						label={ __( 'Delete preview…' ) }
						destructive
						disabled={ disabled }
						onClick={ () => onDeletePreview( selected.snapshot! ) }
					/>
				</>
			) }
		</SiteAddressActionsMenu>
	);
}
