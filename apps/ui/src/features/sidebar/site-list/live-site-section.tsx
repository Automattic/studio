import {
	Badge,
	Menu,
	NotificationDot,
	SidebarIconButton,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
	ThumbnailPreviewTrigger,
	type createThumbnailPreviewHandle,
} from '@studio/ds';
import { HashIcon, SquarePenIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { canStartSiteChat } from '@/data/use-open-site';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { describePreviewExpiry } from '@/data/live-preview';
import { getEnvironmentLabel, getSiteType, siteIcons } from '@/data/site-environment';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { LiveSiteMenuItems, SiteSectionSubmenu, useLiveSiteActions } from '@/features/sites';
import { useRowPressed, useSelectableRow } from './selection';
import { SiteRowActionsMenu, SiteRowMenu } from './site-row-menu';
import { memoRow } from './sidebar-reorderable-list';
import { SiteChats, SiteChatsToggle } from './site-chats';
import styles from './style.module.css';
import type { SiteRow } from './sidebar-collections';
import type { AiSessionSummary } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

// A remote site in live mode: its chats work on it directly, and it has no server to start.
export const LiveSiteSection = memoRow( function LiveSiteSection( {
	rowLabel,
	thumbnailPreview,
	row,
	hasNamesake,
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
	mentioned,
	conversationUnread,
	conversationActive,
	multiplayerContent,
	channelLayout,
	onNewChannel,
}: {
	rowLabel: string;
	thumbnailPreview: ReturnType< typeof createThumbnailPreviewHandle< string > >;
	row: SiteRow;
	hasNamesake: boolean;
	chats: AiSessionSummary[];
	narrow: boolean;
	isChatActive: boolean;
	isContextActive: boolean;
	activeSessionId?: string;
	revealChatId?: string;
	expanded: boolean;
	loadError: boolean;
	reorderable: boolean;
	onToggle?: ( siteId: string ) => void;
	onSelectSite: ( site: SiteRow[ 'site' ] ) => void;
	onReorderChats: ( row: SiteRow, ids: string[] ) => void;
	onSiteOpen?: () => void;
	itemProps?: ReorderableItemProps;
	showUnread?: boolean;
	mentioned?: boolean;
	conversationUnread?: boolean;
	conversationActive?: boolean;
	multiplayerContent?: ReactNode;
	channelLayout?: boolean;
	onNewChannel?: ( focus: RefObject< HTMLButtonElement | null > ) => void;
} ) {
	const { site } = row;
	const SiteIcon = siteIcons[ getSiteType( site.liveRemote?.site ) ];
	const selectable = useSelectableRow( sitePinKey( site.id ) );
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
	const note = expiry ?? environment ?? ( hasNamesake ? __( 'Live' ) : undefined );
	const { draft } = useSiteChatDraft( site.id );
	const pendingChat =
		draft.pendingPrompt !== undefined && ! chats.some( ( chat ) => chat.id === draft.sessionId );
	const hasChats = chats.length > 0 || pendingChat;
	const hasContent = hasChats || !! multiplayerContent;
	const showContent = expanded && ( hasContent || loadError );
	const unread =
		showUnread &&
		! showContent &&
		( conversationUnread || chats.some( ( chat ) => chat.unread && chat.id !== activeSessionId ) );
	const agentActivity = useSiteAgentActivity( row.sessionIds );
	const needsInput = ! expanded && agentActivity === 'pending-question';
	const highlighted =
		isContextActive ||
		( isChatActive &&
			( ! showContent || ( ! activeSessionId && ! pendingChat && ! conversationActive ) ) );
	const actions = useLiveSiteActions( site, { onOpen: onSiteOpen } );
	const labelRef = useRef< HTMLButtonElement >( null );
	const actionsRef = useRef< HTMLButtonElement >( null );
	const channelItem = ( focus: RefObject< HTMLButtonElement | null > ) =>
		onNewChannel && (
			<Menu.Item onClick={ () => onNewChannel( focus ) }>
				<HashIcon />
				{ __( 'New channel' ) }
			</Menu.Item>
		);
	const sectionMenu = <SiteSectionSubmenu siteIds={ [ site.id ] } pinned={ actions.pinned } />;
	const actionsMenu = (
		<SiteRowActionsMenu
			triggerRef={ actionsRef }
			actions={ actions }
			open={ menuOpen === 'actions' }
			onOpenChange={ ( open ) => handleMenuChange( 'actions', open ) }
		>
			{ channelItem( actionsRef ) }
			<LiveSiteMenuItems actions={ actions } sectionMenu={ sectionMenu } />
		</SiteRowActionsMenu>
	);
	const canToggle = !! onToggle && ( hasContent || loadError );

	return (
		<SidebarMenuItem { ...itemProps } className={ clsx( styles.site, itemProps?.className ) }>
			<ThumbnailPreviewTrigger
				handle={ thumbnailPreview }
				payload={ site.id }
				disabled={ menuOpen !== null || !! itemProps?.[ 'data-reorder-preview' ] }
				render={
					<SidebarMenuRow>
						<SiteRowMenu
							actions={ actions }
							open={ menuOpen === 'context' }
							onOpenChange={ ( open ) => handleMenuChange( 'context', open ) }
							trigger={
								<SidebarMenuButton
									render={ <div /> }
									{ ...selectable }
									active={ highlighted }
									className={ styles.siteRow }
									data-has-expiry={ !! expiry || undefined }
									data-needs-input={ ( ! narrow && needsInput ) || undefined }
									onClick={ () => onSelectSite( site ) }
								>
									<SiteIcon />
									<div className={ styles.siteText }>
										<SidebarMenuLabel
											render={ <button type="button" ref={ labelRef } /> }
											aria-description={ note ?? __( 'Live site' ) }
											aria-current={
												isContextActive ||
												( isChatActive && ! ( showContent && conversationActive ) )
													? 'page'
													: undefined
											}
											aria-pressed={ pressed }
											aria-keyshortcuts={ itemProps?.[ 'data-reorder-keys' ] }
											aria-expanded={ ! narrow && onToggle && hasContent ? showContent : undefined }
										>
											{ rowLabel }
										</SidebarMenuLabel>

										{ note && <span className={ styles.environment }>{ note }</span> }
									</div>
									{ ! showContent && mentioned ? (
										<Badge
											variant="accent"
											size="count"
											role="img"
											aria-label={ __( 'You were mentioned' ) }
										>
											@
										</Badge>
									) : unread ? (
										<NotificationDot position="inline" label={ __( 'Unread' ) } />
									) : null }
								</SidebarMenuButton>
							}
						>
							{ channelItem( labelRef ) }
							<LiveSiteMenuItems actions={ actions } sectionMenu={ sectionMenu } />
						</SiteRowMenu>
						{ narrow ? (
							canToggle ? (
								<SiteChatsToggle
									needsInput={ needsInput }
									name={ rowLabel }
									expanded={ showContent }
									onToggle={ () => onToggle( site.id ) }
								>
									{ onNewChannel && actionsMenu }
								</SiteChatsToggle>
							) : onNewChannel ? (
								<SidebarMenuActions data-reorder-exclude>{ actionsMenu }</SidebarMenuActions>
							) : null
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
								{ ! channelLayout && ( ! showUnread || canStartSiteChat( site ) ) && (
									<SidebarIconButton
										icon={ <SquarePenIcon /> }
										label={ sprintf( __( 'New chat for %s' ), rowLabel ) }
										onClick={ actions.newChat }
									/>
								) }
								{ actionsMenu }
							</SidebarMenuActions>
						) }
					</SidebarMenuRow>
				}
			/>
			{ actions.inviteDialog }
			{ actions.renameDialog }
			{ actions.removeDialog }
			{ showContent && multiplayerContent }
			{ ! channelLayout && expanded && ( hasChats || loadError ) && (
				<SiteChats
					site={ site }
					chats={ chats }
					loadError={ loadError }
					reorderable={ reorderable }
					activeSessionId={ activeSessionId }
					revealChatId={ revealChatId }
					pendingChat={
						pendingChat
							? {
									label: draft.pendingPrompt ?? '',
									active: isChatActive && ! activeSessionId,
							  }
							: undefined
					}
					onOpenDraft={ actions.newChat }
					onReorderChats={ ( ids ) => onReorderChats( row, ids ) }
					onSiteOpen={ onSiteOpen }
				/>
			) }
		</SidebarMenuItem>
	);
} );
