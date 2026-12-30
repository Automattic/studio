import {
	Badge,
	SidebarIconButton,
	NotificationDot,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
	ThumbnailPreviewTrigger,
	type createThumbnailPreviewHandle,
} from '@studio/ds';
import { GlobeIcon, SquarePenIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useIsSiteStarting, useIsSiteStopping, useSiteOperation } from '@/data/queries/use-sites';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getStagedAnnotations } from '@/features/annotations';
import { hasComposerDraft } from '@/features/composer';
import { XdebugIcon } from '@/features/sidebar/xdebug-icon';
import { useSiteActions } from '@/features/sites';
import { useRowPressed, useSelectableRow } from './selection';
import { memoRow } from './sidebar-reorderable-list';
import { SiteChats, SiteChatsToggle } from './site-chats';
import { LocalRowMenuItems, SiteRowMenu } from './site-row-menu';
import { getSiteStatus } from './site-status';
import { SiteStatusButton } from './site-status-button';
import styles from './style.module.css';
import type { SiteRow } from './sidebar-collections';
import type { AiSessionSummary } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

export const SiteSection = memoRow( function SiteSection( {
	row,
	hasNamesake,
	thumbnailPreview,
	chats,
	narrow,
	isChatActive,
	isContextActive,
	activeSessionId,
	revealChatId,
	expanded,
	loadError,
	reorderable,
	onToggle,
	onSelectSite,
	onReorderChats,
	onSiteOpen,
	itemProps,
	showUnread,
	channel,
	channelUnread,
}: {
	row: SiteRow;
	// A live site has the same name, so this row says where it is.
	hasNamesake: boolean;
	thumbnailPreview: ReturnType< typeof createThumbnailPreviewHandle< string > >;
	// The site's chats listed under its row, in order.
	chats: AiSessionSummary[];
	narrow: boolean;
	isChatActive: boolean;
	isContextActive: boolean;
	activeSessionId?: string;
	revealChatId?: string;
	// Lists the site's chats under its row.
	expanded: boolean;
	loadError: boolean;
	reorderable: boolean;
	onToggle?: ( siteId: string ) => void;
	onSelectSite: ( site: SiteRow[ 'site' ] ) => void;
	onReorderChats: ( row: SiteRow, ids: string[] ) => void | Promise< unknown >;
	onSiteOpen?: () => void;
	// Drag handling, when the row is in a reorderable list.
	itemProps?: ReorderableItemProps;
	showUnread?: boolean;
	channel?: React.ReactNode;
	channelUnread?: boolean;
} ) {
	const { site } = row;
	const siteName = getSiteDisplayName( site.name );
	const [ openMenu, setOpenMenu ] = useState< 'context' | 'actions' | null >( null );
	const handleMenuChange = ( menu: 'context' | 'actions', open: boolean ) => {
		if ( open ) thumbnailPreview.close();
		setOpenMenu( open ? menu : null );
	};
	const selectable = useSelectableRow( sitePinKey( site.id ) );
	const pressed = useRowPressed( sitePinKey( site.id ) );

	const isActive = isChatActive || isContextActive;
	const { draft } = useSiteChatDraft( site.id );
	const pendingChat =
		draft.pendingPrompt !== undefined && ! chats.some( ( chat ) => chat.id === draft.sessionId );
	const hasChats = !! channel || chats.length > 0 || pendingChat;
	const showChats = expanded && ( hasChats || loadError );
	const agentActivity = useSiteAgentActivity( row.sessionIds );
	const needsInput = ! expanded && agentActivity === 'pending-question';
	// Highlighted, with its actions showing, unless its open chat is listed under it.
	const highlighted =
		( isChatActive && ( ! showChats || ( ! activeSessionId && ! pendingChat ) ) ) ||
		isContextActive;
	const isPreview = !! itemProps?.[ 'data-reorder-preview' ];
	const isStarting = useIsSiteStarting( site.id );
	const isStopping = useIsSiteStopping( site.id );
	const operation = useSiteOperation( site );
	const status = getSiteStatus( site, isStarting, isStopping, operation );
	const preview = useSessionPreviewActions();
	const runLayoutTransition = useUserWorkspaceLayoutTransition( site.id );
	const handleStartSite = () => {
		if ( narrow || ! isActive ) onSelectSite( site );
		else preview?.setOpen( true );
	};

	const actions = useSiteActions( site, { onOpen: onSiteOpen, onStart: handleStartSite } );

	const siteRow = (
		<SidebarMenuRow>
			<SiteRowMenu
				open={ openMenu === 'context' }
				onOpenChange={ ( open ) => handleMenuChange( 'context', open ) }
				actions={ actions }
				trigger={
					<SidebarMenuButton
						render={ <div /> }
						{ ...selectable }
						active={ highlighted && ! isPreview }
						className={ styles.siteRow }
						data-needs-input={ ( ! narrow && needsInput ) || undefined }
						onClick={ () => onSelectSite( site ) }
					>
						<span
							data-icon="inline-start"
							role={ site.enableXdebug ? 'img' : undefined }
							aria-label={ site.enableXdebug ? __( 'Xdebug enabled' ) : undefined }
						>
							{ site.enableXdebug ? <XdebugIcon /> : <GlobeIcon /> }
							{ status === 'running' && (
								<NotificationDot
									position="icon"
									tone="current"
									className={ styles.runningSiteDot }
								/>
							) }
						</span>
						<div className={ styles.siteText }>
							<SidebarMenuLabel
								render={ <button type="button" /> }
								className={ status === 'transitioning' ? 'studio-shimmer' : undefined }
								aria-description={ __( 'Local site' ) }
								aria-current={ isChatActive || isContextActive ? 'page' : undefined }
								aria-pressed={ pressed }
								aria-keyshortcuts={ itemProps?.[ 'data-reorder-keys' ] }
								aria-expanded={ ! narrow && onToggle && hasChats ? showChats : undefined }
							>
								{ siteName }
							</SidebarMenuLabel>
							{ hasNamesake && <span className={ styles.environment }>{ __( 'Local' ) }</span> }
						</div>
						{ showUnread &&
							! showChats &&
							( channelUnread ||
								chats.some( ( chat ) => chat.unread && chat.id !== activeSessionId ) ) && (
								<NotificationDot position="inline" label={ __( 'Unread' ) } />
							) }
					</SidebarMenuButton>
				}
			>
				<LocalRowMenuItems
					actions={ actions }
					closeMenu={ () => handleMenuChange( 'context', false ) }
				/>
			</SiteRowMenu>
			{ ! isPreview &&
				( narrow ? (
					onToggle &&
					( hasChats || loadError ) && (
						<SiteChatsToggle
							needsInput={ needsInput }
							name={ siteName }
							expanded={ showChats }
							onToggle={ () => onToggle( site.id ) }
						/>
					)
				) : (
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
						{ ! channel && (
							<SidebarIconButton
								icon={ <SquarePenIcon /> }
								label={ sprintf( __( 'New chat for %s' ), siteName ) }
								onClick={ () => {
									const shown = preview?.current();
									const hideChat =
										isChatActive &&
										! activeSessionId &&
										!! site.running &&
										shown?.siteId === site.id &&
										shown.open &&
										! shown.chatHiddenBySiteId[ site.id ] &&
										! hasComposerDraft( `site:${ site.id }` ) &&
										! draft.failedPrompts?.length &&
										! draft.firstSend &&
										getStagedAnnotations( site.id ).length === 0;
									if ( ! hideChat ) return actions.newChat();
									onSiteOpen?.();
									runLayoutTransition( () => preview?.setChatHidden( true, site.id ) );
								} }
							/>
						) }
						<SiteStatusButton
							menuOpen={ openMenu === 'actions' }
							onMenuOpenChange={ ( open ) => handleMenuChange( 'actions', open ) }
							actions={ actions }
							isStarting={ isStarting }
							isStopping={ isStopping }
						/>
					</SidebarMenuActions>
				) ) }
		</SidebarMenuRow>
	);

	return (
		<SidebarMenuItem { ...itemProps } className={ clsx( styles.site, itemProps?.className ) }>
			{ isPreview ? (
				siteRow
			) : (
				<ThumbnailPreviewTrigger
					handle={ thumbnailPreview }
					payload={ site.id }
					disabled={ openMenu !== null }
					render={ siteRow }
				/>
			) }
			{ actions.dialogs }
			{ showChats &&
				( channel || (
					<SiteChats
						site={ site }
						chats={ chats }
						loadError={ loadError }
						reorderable={ reorderable }
						activeSessionId={ activeSessionId }
						revealChatId={ revealChatId }
						pendingChat={
							pendingChat
								? { label: draft.pendingPrompt ?? '', active: isChatActive && ! activeSessionId }
								: undefined
						}
						onOpenDraft={ actions.newChat }
						onReorderChats={ ( ids ) => onReorderChats( row, ids ) }
						onSiteOpen={ onSiteOpen }
					/>
				) ) }
		</SidebarMenuItem>
	);
} );
