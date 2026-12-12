import {
	Badge,
	Menu,
	SidebarIconButton,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
} from '@studio/ds';
import {
	CloudIcon,
	EllipsisVerticalIcon,
	SquarePenIcon,
	TriangleAlertIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useSiteConversations } from '@/data/queries/use-site-conversations';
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
	const selectable = useSelectableRow( sitePinKey( site.id ) );
	const bulk = useIsBulkTarget( sitePinKey( site.id ) );
	const pressed = useRowPressed( sitePinKey( site.id ) );
	const [ menuOpen, setMenuOpen ] = useState( false );
	const sectionRef = useRef< HTMLLIElement >( null );
	const { draft } = useSiteChatDraft( site.id );
	const pendingChat =
		draft.pendingPrompt !== undefined && ! chats.some( ( chat ) => chat.id === draft.sessionId );
	const conversations = useSiteConversations( site, expanded );
	const conversationItems = conversations.data ?? [];
	const conversationsError = conversations.error ? conversations.error.message : undefined;
	const showChats =
		expanded &&
		( chats.length > 0 ||
			pendingChat ||
			loadError ||
			conversationItems.length > 0 ||
			!! conversationsError );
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
			<Menu.ContextMenuRoot open={ menuOpen } onOpenChange={ setMenuOpen }>
				<Menu.ContextMenuTrigger
					{ ...actions.shortcuts }
					render={
						<SidebarMenuButton
							render={ <div /> }
							{ ...selectable }
							active={ highlighted }
							className={ styles.siteRow }
							data-needs-input={ needsInput || undefined }
							onClick={ handleOpenSite }
						>
							<CloudIcon />
							<div className={ styles.siteText }>
								<SidebarMenuLabel
									render={ <button type="button" /> }
									aria-description={ __( 'Live site' ) }
									aria-current={ isChatActive ? 'page' : undefined }
									aria-pressed={ pressed }
									aria-expanded={
										onOpen && ( chats.length > 0 || pendingChat || conversationItems.length > 0 )
											? showChats
											: undefined
									}
								>
									{ rowLabel }
								</SidebarMenuLabel>
							</div>
						</SidebarMenuButton>
					}
				/>
				{ bulk ? (
					<BulkMenu
						sourceSiteId={ site.id }
						onClose={ () => setMenuOpen( false ) }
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
				<Menu.Root modal={ false }>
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
				siteConversations={
					conversations.data || conversationsError
						? {
								items: conversationItems,
								error: conversationsError,
								onRetry: () => void conversations.refetch(),
						  }
						: undefined
				}
			/>
		</SidebarMenuItem>
	);
} );
