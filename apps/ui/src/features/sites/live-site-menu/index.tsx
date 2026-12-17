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
import { ChevronDownIcon, ExternalLinkIcon, TrashIcon } from '@studio/ds/icons';
import { getProvider } from '@studio/providers';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { RocketIcon } from 'lucide-react';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { useConnector } from '@/data/core';
import { updateSidebarSite } from '@/data/queries/use-live-sites';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { getEnvironmentLabel, getSiteType, siteIcons } from '@/data/site-environment';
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
	const [ removing, setRemoving ] = useState< 'remove' | 'delete' >();
	const url = site.liveRemote?.site.preview?.shareUrl ?? site.url ?? '';
	const { wpcomDashboardUrl } = site;
	const remote = site.liveRemote;
	const removable = remote && ( remote.site.inSidebar || ! getProvider( remote.provider ).account );
	// A site that isn't launched yet is the user's to launch, or to delete where the host can.
	const unlaunched = remote?.site.preview;
	const launchUrl = unlaunched && ! unlaunched.expired ? unlaunched.launchUrl : undefined;
	const deletable = !! unlaunched && !! connector.removeLiveSite;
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
		remove: removable ? () => setRemoving( 'remove' ) : undefined,
		delete: deletable ? () => setRemoving( 'delete' ) : undefined,
		// Rendered apart from the menu, which closes when the dialog opens.
		removeDialog: removing && remote && (
			<RemoveLiveSiteDialog
				remote={ remote }
				deletes={ removing === 'delete' ? site.id : undefined }
				onClose={ () => setRemoving( undefined ) }
			/>
		),
	};
}

function RemoveLiveSiteDialog( {
	remote,
	deletes,
	onClose,
}: {
	remote: NonNullable< SiteDetails[ 'liveRemote' ] >;
	// The site to delete on WordPress.com, rather than take out of the sidebar.
	deletes?: string;
	onClose: () => void;
} ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const cancel = useRef< HTMLButtonElement >( null );
	const { provider, site } = remote;
	const remove = useMutation( {
		mutationFn: async () => {
			if ( deletes ) {
				await connector.removeLiveSite!( deletes );
			} else {
				await connector.removeRemoteSite( provider, site.id );
			}
		},
		onSuccess: async () => {
			if ( deletes ) {
				await queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( provider ) } );
			} else {
				await updateSidebarSite( queryClient, provider, site.id, false );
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
							getRemoteSiteName( site )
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
			{ ( actions.remove || actions.delete ) && <Menu.Separator /> }
			{ actions.remove && (
				<Menu.Item onClick={ actions.remove }>
					<TrashIcon />
					{ __( 'Remove from sidebar' ) }
				</Menu.Item>
			) }
			{ actions.delete && (
				<Menu.Item onClick={ actions.delete }>
					<TrashIcon />
					{ __( 'Delete site' ) }
				</Menu.Item>
			) }
		</div>
	);
}

// The header's menu for a live site, in place of a local site's.
export function LiveSiteMenu( { site }: { site: SiteDetails } ) {
	const actions = useLiveSiteActions( site );
	const { sectionMenu, sectionDialog } = useSiteSectionMenu( site.id, actions.pinned );
	const name = getRemoteSiteName( site );
	const SiteIcon = siteIcons[ getSiteType( site.liveRemote?.site ) ];
	const liveLabel = getEnvironmentLabel( site.liveRemote?.site ) ?? __( 'Live site' );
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
					<SiteIcon data-icon="inline-start" />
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
