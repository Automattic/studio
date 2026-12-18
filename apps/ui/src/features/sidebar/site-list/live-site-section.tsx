import {
	Badge,
	Menu,
	SidebarIconButton,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
	ThumbnailPreviewTrigger,
	type createThumbnailPreviewHandle,
} from '@studio/ds';
import { EllipsisVerticalIcon, SquarePenIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { describePreviewExpiry } from '@/data/live-preview';
import { getEnvironmentLabel, getSiteType, siteIcons } from '@/data/site-environment';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useOpenSite } from '@/data/use-open-site';
import { LiveSiteMenuItems, SiteSectionSubmenu, useLiveSiteActions } from '@/features/sites';
import { BulkMenu, useIsBulkTarget, useRowPressed, useSelectableRow } from './selection';
import { memoRow } from './sidebar-reorderable-list';
import { SiteChats } from './site-chats';
import styles from './style.module.css';
import type { SiteRow } from './sidebar-collections';
import type { AiSessionSummary } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

const stopPropagation = ( event: MouseEvent< HTMLElement > | PointerEvent< HTMLElement > ) =>
	event.stopPropagation();

// A remote site in live mode: its chats work on it directly, and it has no server to start.
export const LiveSiteSection = memoRow( function LiveSiteSection( {
	rowLabel,
	thumbnailPreview,
	row,
	chats,
	isChatActive,
	activeSessionId,
	expanded,
	loadError,
	reorderable,
	onOpen,
	onReorderChats,
	onSiteOpen,
	itemProps,
}: {
	rowLabel: string;
	thumbnailPreview: ReturnType< typeof createThumbnailPreviewHandle< string > >;
	row: SiteRow;
	chats: AiSessionSummary[];
	isChatActive: boolean;
	activeSessionId?: string;
	expanded: boolean;
	loadError: boolean;
	reorderable: boolean;
	onOpen?: ( siteId: string, openSite?: () => void ) => void;
	onReorderChats: ( row: SiteRow, ids: string[] ) => void;
	onSiteOpen?: () => void;
	itemProps?: ReorderableItemProps;
} ) {
	const { site } = row;
	const SiteIcon = siteIcons[ getSiteType( site.liveRemote?.site ) ];
	const selectable = useSelectableRow( sitePinKey( site.id ) );
	const bulk = useIsBulkTarget( sitePinKey( site.id ) );
	const pressed = useRowPressed( sitePinKey( site.id ) );
	const [ menuOpen, setMenuOpen ] = useState< 'context' | 'actions' | null >( null );
	const handleMenuChange = ( menu: 'context' | 'actions', open: boolean ) => {
		if ( open ) thumbnailPreview.close();
		setMenuOpen( open ? menu : null );
	};
	const environment = getEnvironmentLabel( site.liveRemote?.site );
	const locale = useUserLocale();
	const preview = site.liveRemote?.site.preview;
	const expiry = preview && describePreviewExpiry( preview, { format: 'date', locale } );
	const note = expiry ?? environment;
	const sectionRef = useRef< HTMLLIElement >( null );
	const { draft } = useSiteChatDraft( site.id );
	const pendingChat =
		draft.pendingPrompt !== undefined && ! chats.some( ( chat ) => chat.id === draft.sessionId );
	const showChats = expanded && ( chats.length > 0 || pendingChat || loadError );
	const agentActivity = useSiteAgentActivity( row.sessionIds );
	const needsInput = ! expanded && agentActivity === 'pending-question';
	const highlighted = isChatActive && ( ! showChats || ( ! activeSessionId && ! pendingChat ) );
	useEffect( () => {
		if ( isChatActive ) sectionRef.current?.scrollIntoView?.( { block: 'nearest' } );
	}, [ isChatActive ] );
	const openSite = useOpenSite( { animateSelection: ! ( onOpen && isChatActive && expanded ) } );
	const handleOpenSite = () => {
		if ( onOpen ) {
			onOpen( site.id, isChatActive ? undefined : () => openSite( site ) );
			return;
		}
		onSiteOpen?.();
		openSite( site );
	};
	const actions = useLiveSiteActions( site, { onOpen: onSiteOpen } );
	const siteName = getRemoteSiteName( site );
	const sectionMenu = <SiteSectionSubmenu siteIds={ [ site.id ] } pinned={ actions.pinned } />;

	return (
		<SidebarMenuItem
			{ ...itemProps }
			ref={ sectionRef }
			className={ clsx( styles.site, itemProps?.className ) }
		>
			<ThumbnailPreviewTrigger
				handle={ thumbnailPreview }
				payload={ site.id }
				disabled={ menuOpen !== null || !! itemProps?.[ 'data-reorder-preview' ] }
				render={
					<SidebarMenuRow>
						<Menu.ContextMenuRoot
							open={ menuOpen === 'context' }
							onOpenChange={ ( open ) => handleMenuChange( 'context', open ) }
						>
							<Menu.ContextMenuTrigger
								{ ...actions.shortcuts }
								render={
									<SidebarMenuButton
										render={ <div /> }
										{ ...selectable }
										active={ highlighted }
										className={ styles.siteRow }
										data-has-expiry={ !! expiry || undefined }
										data-needs-input={ needsInput || undefined }
										onClick={ handleOpenSite }
									>
										<SiteIcon />
										<div className={ styles.siteText }>
											<SidebarMenuLabel
												render={ <button type="button" /> }
												aria-description={ note ?? __( 'Live site' ) }
												aria-current={ isChatActive ? 'page' : undefined }
												aria-pressed={ pressed }
												aria-expanded={
													onOpen && ( chats.length > 0 || pendingChat ) ? showChats : undefined
												}
											>
												{ rowLabel }
											</SidebarMenuLabel>
											{ note && <span className={ styles.environment }>{ note }</span> }
										</div>
									</SidebarMenuButton>
								}
							/>
							{ bulk ? (
								<BulkMenu
									sourceSiteId={ site.id }
									onClose={ () => setMenuOpen( null ) }
									onClick={ stopPropagation }
									onPointerDown={ stopPropagation }
								/>
							) : (
								<Menu.ContextPopup
									aria-label={ siteName }
									onClick={ stopPropagation }
									onPointerDown={ stopPropagation }
									{ ...actions.shortcuts }
								>
									<LiveSiteMenuItems actions={ actions } sectionMenu={ sectionMenu } />
								</Menu.ContextPopup>
							) }
						</Menu.ContextMenuRoot>
						<SidebarMenuActions
							showOnHover={ ! highlighted && ! needsInput }
							className={ styles.siteActions }
							data-reorder-exclude
						>
							{ needsInput ? (
								<Badge
									className={ styles.needsInputBadge }
									variant="accent"
									size="icon"
									role="status"
									aria-label={ __( 'WordPress Studio needs an answer.' ) }
								>
									<TriangleAlertIcon />
								</Badge>
							) : null }
							<SidebarIconButton
								size="compact"
								icon={ <SquarePenIcon /> }
								label={ sprintf( __( 'New chat for %s' ), rowLabel ) }
								onClick={ actions.newChat }
							/>
							<Menu.Root
								modal={ false }
								onOpenChange={ ( open ) => handleMenuChange( 'actions', open ) }
							>
								<Menu.Trigger
									render={
										<SidebarIconButton
											size="compact"
											icon={ <EllipsisVerticalIcon /> }
											label={ sprintf( __( 'Actions for %s' ), rowLabel ) }
											tooltipLabel={ __( 'Site menu' ) }
											{ ...actions.shortcuts }
										/>
									}
								/>
								<Menu.Popup aria-label={ siteName } { ...actions.shortcuts }>
									<LiveSiteMenuItems actions={ actions } sectionMenu={ sectionMenu } />
								</Menu.Popup>
							</Menu.Root>
						</SidebarMenuActions>
					</SidebarMenuRow>
				}
			/>
			{ actions.removeDialog }
			<SiteChats
				site={ site }
				chats={ chats }
				open={ showChats }
				expanded={ expanded }
				loadError={ loadError }
				reorderable={ reorderable }
				activeSessionId={ activeSessionId }
				pendingChat={
					pendingChat
						? { label: draft.pendingPrompt ?? '', active: isChatActive && ! activeSessionId }
						: undefined
				}
				onOpenDraft={ actions.newChat }
				onReorderChats={ ( ids ) => onReorderChats( row, ids ) }
				onSiteOpen={ onSiteOpen }
			/>
		</SidebarMenuItem>
	);
} );
