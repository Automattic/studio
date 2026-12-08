import { Badge, Button, Menu, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import {
	ChevronDownIcon,
	ExternalLinkIcon,
	GlobeIcon,
	LinkIcon,
	PinIcon,
	SquarePenIcon,
	UnpinIcon,
} from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useState, type ReactNode } from 'react';
import { useConnector } from '@/data/core';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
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
	const url = site.url ?? '';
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
	};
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
			<Tooltip>
				<TooltipTrigger render={ <Badge variant="muted" /> }>{ __( 'Live' ) }</TooltipTrigger>
				<TooltipContent side="bottom">
					{ __( 'Changes go to the live site right away.' ) }
				</TooltipContent>
			</Tooltip>
		</>
	);
}
