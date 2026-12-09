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
} from '@studio/ds';
import {
	ChevronDownIcon,
	ExternalLinkIcon,
	GlobeIcon,
	LinkIcon,
	PinIcon,
	SquarePenIcon,
	TrashIcon,
	UnpinIcon,
} from '@studio/ds/icons';
import { getProvider, parseRemoteSite } from '@studio/providers';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { useConnector } from '@/data/core';
import { invalidateAddedSites } from '@/data/queries/use-live-sites';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import { REMOTE_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import styles from '../site-menu/style.module.css';
import type { SiteDetails } from '@/data/core';

// What a live site offers: its chats, and the site itself on its host.
export function useLiveSiteActions( site: SiteDetails, { onOpen }: { onOpen?: () => void } = {} ) {
	const connector = useConnector();
	const navigate = useNavigate();
	const preview = useOptionalSessionPreviewUI();
	const runLayoutTransition = useUserWorkspaceLayoutTransition( site.id );
	const { isPinned, togglePin } = useSidebarPins();
	const [ removing, setRemoving ] = useState( false );
	const url = site.url ?? '';
	// A provider without an account lists the sites the user added, which the user can remove.
	const removable = ! getProvider( parseRemoteSite( site.id ).provider ).account;
	return {
		pinned: isPinned( sitePinKey( site.id ) ),
		newChat: () => {
			onOpen?.();
			runLayoutTransition( () => {
				preview?.setChatHidden( false, site.id );
				return navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } );
			} );
		},
		openSite: () => void connector.openExternalUrl( url ),
		openDashboard: () =>
			void connector.openExternalUrl( `${ url.replace( /\/+$/, '' ) }/wp-admin/` ),
		copyLink: () => void connector.copyText( url ),
		togglePin: () => togglePin( sitePinKey( site.id ) ),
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
			await Promise.all( [
				invalidateAddedSites( queryClient, provider ),
				queryClient.invalidateQueries( { queryKey: REMOTE_SITES_QUERY_KEY } ),
			] );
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
							'Local sites connected to it are disconnected. Nothing changes on the server, and you can add it again later.'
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
	sectionMenu,
}: {
	sectionMenu?: ReactNode;
	actions: ReturnType< typeof useLiveSiteActions >;
} ) {
	return (
		<>
			<Menu.Item onClick={ actions.openSite }>
				<ExternalLinkIcon />
				{ __( 'Open site' ) }
			</Menu.Item>
			<Menu.Item onClick={ actions.openDashboard }>
				<ExternalLinkIcon />
				{ __( 'Open dashboard' ) }
			</Menu.Item>
			<Menu.Separator />
			<Menu.Item onClick={ actions.togglePin }>
				{ actions.pinned ? <UnpinIcon /> : <PinIcon /> }
				{ actions.pinned ? __( 'Unpin' ) : __( 'Pin' ) }
			</Menu.Item>
			{ sectionMenu }
			<Menu.Separator />
			<Menu.Item onClick={ actions.copyLink }>
				<LinkIcon />
				{ __( 'Copy link' ) }
			</Menu.Item>
			{ actions.remove && (
				<>
					<Menu.Separator />
					<Menu.Item onClick={ actions.remove }>
						<TrashIcon />
						{ __( 'Remove from WordPress Studio' ) }
					</Menu.Item>
				</>
			) }
		</>
	);
}

// The header's menu for a live site, in place of a local site's.
export function LiveSiteMenu( { site }: { site: SiteDetails } ) {
	const actions = useLiveSiteActions( site );
	const [ menuOpen, setMenuOpen ] = useState( false );
	const label = __( 'Site menu' );
	return (
		<>
			<Menu.Root key={ site.id } open={ menuOpen } onOpenChange={ setMenuOpen } modal={ false }>
				<Tooltip>
					<Menu.Trigger
						render={
							<TooltipTrigger
								render={
									<Button variant="ghost" aria-label={ label } className={ styles.trigger } />
								}
							/>
						}
					>
						<GlobeIcon data-icon="inline-start" />
						<span className={ styles.siteName }>{ site.name }</span>
						<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
					</Menu.Trigger>
					<TooltipContent side="bottom">{ label }</TooltipContent>
				</Tooltip>
				<Menu.Popup side="bottom" align="start">
					<Menu.Item onClick={ actions.newChat }>
						<SquarePenIcon />
						{ __( 'New chat' ) }
					</Menu.Item>
					<Menu.Separator />
					<LiveSiteMenuItems actions={ actions } />
				</Menu.Popup>
			</Menu.Root>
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
