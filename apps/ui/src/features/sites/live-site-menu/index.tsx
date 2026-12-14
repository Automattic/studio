import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Menu,
	ToolbarButton,
} from '@studio/ds';
import { ChevronDownIcon, CloudIcon, ExternalLinkIcon, TrashIcon } from '@studio/ds/icons';
import { getProvider, parseRemoteSite } from '@studio/providers';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { RocketIcon } from 'lucide-react';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { useConnector } from '@/data/core';
import { invalidateAddedSites } from '@/data/queries/use-live-sites';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { LIVE_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { CopyLinkMenuItem } from '@/features/clipboard';
import { useItemShortcuts } from '@/features/sites/use-item-shortcuts';
import { SiteChatMenuItems, SitePinMenuItem } from '../site-menu/shared-items';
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
	const { wpcomDashboardUrl } = site;
	// A provider without an account lists the sites the user keeps in live mode, which they can remove.
	const removable = ! getProvider( parseRemoteSite( site.id ).provider ).account;
	// A site made here that isn't launched yet is the user's to launch or delete.
	const { livePreview } = site;
	const launchUrl = livePreview && ! livePreview.expired ? livePreview.launchUrl : undefined;
	const deletable = !! livePreview && !! connector.removeLiveSite;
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
		manageOnWpcom: wpcomDashboardUrl
			? () => void connector.openExternalUrl( wpcomDashboardUrl )
			: undefined,
		togglePin: togglePinned,
		launch: launchUrl ? () => void connector.openExternalUrl( launchUrl ) : undefined,
		remove: removable ? () => setRemoving( true ) : undefined,
		delete: deletable ? () => setRemoving( true ) : undefined,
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
	const deletes = !! site.livePreview && !! connector.removeLiveSite;
	const remove = useMutation( {
		mutationFn: async () => {
			if ( deletes ) {
				await connector.removeLiveSite!( site.id );
			} else {
				await connector.removeRemoteSite( provider, identifier ?? '' );
			}
		},
		onSuccess: async () => {
			if ( deletes ) {
				await Promise.all( [
					queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( provider ) } ),
					queryClient.invalidateQueries( { queryKey: LIVE_SITES_QUERY_KEY } ),
				] );
			} else {
				await invalidateAddedSites( queryClient, provider );
			}
			onClose();
		},
	} );
	return (
		<AlertDialog open onOpenChange={ ( next ) => ! next && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							deletes
								? /* translators: %s: site name. */ __( 'Delete %s?' )
								: /* translators: %s: site name. */ __( 'Remove %s from the sidebar?' ),
							site.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ deletes
							? __(
									'WordPress.com deletes this site and everything on it. This can’t be undone. Its chats stay readable.'
							  )
							: __(
									'You can add this site back and pick up your chats. The site stays on its server, and publishing connections keep working.'
							  ) }
					</DialogDescription>
				</DialogHeader>
				{ remove.error && <p role="alert">{ remove.error.message }</p> }
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant={ deletes ? 'destructive' : 'neutral' }
						loadingMode="replace"
						loading={ remove.isPending }
						onClick={ () => remove.mutate() }
					>
						{ deletes ? __( 'Delete site' ) : __( 'Remove' ) }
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
			{ actions.launch && (
				<Menu.Item onClick={ actions.launch }>
					<RocketIcon />
					{ __( 'Launch site' ) }
				</Menu.Item>
			) }
			<Menu.Item onClick={ actions.openSite }>
				<ExternalLinkIcon />
				{ __( 'Open in Browser' ) }
			</Menu.Item>
			{ actions.manageOnWpcom && (
				<Menu.Item onClick={ actions.manageOnWpcom }>
					<ExternalLinkIcon />
					{ __( 'Manage on WordPress.com' ) }
				</Menu.Item>
			) }
			<CopyLinkMenuItem url={ actions.url } showCopyNotice />
			<Menu.Separator />
			<SitePinMenuItem pinned={ actions.pinned } togglePin={ actions.togglePin } />
			{ sectionMenu }
			{ ( actions.remove || actions.delete ) && (
				<>
					<Menu.Separator />
					<Menu.Item onClick={ actions.remove ?? actions.delete }>
						<TrashIcon />
						{ actions.remove ? __( 'Remove from sidebar' ) : __( 'Delete site' ) }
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
		</>
	);
}
