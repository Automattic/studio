import {
	AlertDialog,
	Badge,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Menu,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	ToolbarButton,
} from '@studio/ds';
import { ChevronDownIcon, ExternalLinkIcon, CloudIcon, TrashIcon } from '@studio/ds/icons';
import { getProvider, parseRemoteSite } from '@studio/providers';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { useConnector } from '@/data/core';
import { invalidateAddedSites } from '@/data/queries/use-live-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { CopyLinkMenuItem } from '@/features/clipboard';
import { useItemShortcuts } from '@/features/sites/use-item-shortcuts';
import { SiteAdminMenuItem, SiteChatMenuItems, SitePinMenuItem } from '../site-menu/shared-items';
import styles from '../site-menu/style.module.css';
import { useSiteSectionMenu } from '../site-section-menu';
import type { SiteDetails } from '@/data/core';

// What a live site offers: its chats, and the site itself on its host.
export function useLiveSiteActions( site: SiteDetails, { onOpen }: { onOpen?: () => void } = {} ) {
	const connector = useConnector();
	const navigate = useNavigate();
	const preview = useSessionPreviewActions();
	const runLayoutTransition = useUserWorkspaceLayoutTransition( site.id );
	const { isPinned, togglePin } = useSidebarPins();
	const [ removing, setRemoving ] = useState( false );
	const url = site.url ?? '';
	// A provider without an account lists the sites the user keeps in live mode, which they can remove.
	const removable = ! getProvider( parseRemoteSite( site.id ).provider ).account;
	const togglePinned = () => togglePin( sitePinKey( site.id ) );
	const shortcuts = useItemShortcuts( { pin: togglePinned } );
	return {
		siteId: site.id,
		url,
		shortcuts,
		pinned: isPinned( sitePinKey( site.id ) ),
		newChat: () => {
			onOpen?.();
			runLayoutTransition( () => {
				preview?.setChatHidden( false, site.id );
				return navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } );
			} );
		},
		openSite: () => void connector.openExternalUrl( url ),
		openAdmin: () => void connector.openExternalUrl( `${ url.replace( /\/+$/, '' ) }/wp-admin/` ),
		togglePin: togglePinned,
		remove: removable ? () => setRemoving( true ) : undefined,
		// Rendered apart from the menu, which closes when the dialog opens.
		removeDialog: removing && (
			<RemoveLiveSiteDialog site={ site } onClose={ () => setRemoving( false ) } />
		),
	};
}

function RemoveLiveSiteDialog( { site, onClose }: { site: SiteDetails; onClose: () => void } ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const cancel = useRef< HTMLButtonElement >( null );
	const { provider, identifier } = parseRemoteSite( site.id );
	const remove = useMutation( {
		mutationFn: () => connector.removeRemoteSite( provider, identifier ?? '' ),
		onSuccess: async () => {
			await invalidateAddedSites( queryClient, provider );
			onClose();
		},
	} );
	return (
		<AlertDialog open onOpenChange={ ( next ) => ! next && onClose() }>
			<DialogContent layout="confirmation" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: site name. */ __( 'Remove %s from WordPress Studio?' ),
							site.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __(
							'Its chats stay. Nothing changes on the server or in local sites connected to it, and you can add it again later.'
						) }
					</DialogDescription>
				</DialogHeader>
				{ remove.error && <p role="alert">{ remove.error.message }</p> }
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="accent"
						loadingMode="replace"
						loading={ remove.isPending }
						onClick={ () => remove.mutate() }
					>
						{ __( 'Remove' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

export function LiveSiteMenuItems( {
	actions,
	showChatActions = false,
	sectionMenu,
}: {
	showChatActions?: boolean;
	sectionMenu?: ReactNode;
	actions: ReturnType< typeof useLiveSiteActions >;
} ) {
	return (
		<div className={ styles.items }>
			<SiteChatMenuItems
				siteId={ actions.siteId }
				newChat={ showChatActions ? actions.newChat : undefined }
			/>
			<Menu.Item onClick={ actions.openSite }>
				<ExternalLinkIcon />
				{ __( 'Open in Browser' ) }
			</Menu.Item>
			<SiteAdminMenuItem open={ actions.openAdmin } />
			<CopyLinkMenuItem url={ actions.url } showCopyNotice />
			<Menu.Separator />
			<SitePinMenuItem pinned={ actions.pinned } togglePin={ actions.togglePin } />
			{ sectionMenu }
			{ actions.remove && (
				<>
					<Menu.Separator />
					<Menu.Item onClick={ actions.remove }>
						<TrashIcon />
						{ __( 'Remove from WordPress Studio' ) }
					</Menu.Item>
				</>
			) }
		</div>
	);
}

// The header's menu for a live site, in place of a local site's.
export function LiveSiteMenu( { site }: { site: SiteDetails } ) {
	const actions = useLiveSiteActions( site );
	const { sectionMenu, sectionDialog } = useSiteSectionMenu( site.id, actions.pinned );
	const name = getRemoteSiteName( site );
	const liveLabel = __( 'Live site' );
	return (
		<>
			<Menu.Root key={ site.id } modal={ false }>
				<Menu.Trigger
					render={
						<ToolbarButton
							aria-label={ sprintf(
								/* translators: %s: The site's name or domain. */
								__( 'Site menu for %s' ),
								name
							) }
							aria-description={ liveLabel }
							className={ styles.trigger }
							{ ...actions.shortcuts }
							data-item-shortcuts-active="site"
						/>
					}
				>
					<CloudIcon data-icon="inline-start" />
					<span className={ styles.liveSiteName }>{ name }</span>
					<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
				</Menu.Trigger>
				<Menu.Popup aria-label={ name } aria-description={ liveLabel } { ...actions.shortcuts }>
					<LiveSiteMenuItems actions={ actions } showChatActions sectionMenu={ sectionMenu } />
				</Menu.Popup>
			</Menu.Root>
			{ sectionDialog }
			{ actions.removeDialog }
			<Tooltip>
				<TooltipTrigger render={ <Badge variant="muted" /> }>{ __( 'Live' ) }</TooltipTrigger>
				<TooltipContent side="bottom">
					{ __( 'Changes go to the live site right away.' ) }
				</TooltipContent>
			</Tooltip>
		</>
	);
}
