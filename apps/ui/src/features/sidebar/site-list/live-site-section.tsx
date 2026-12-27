import {
	Badge,
	SidebarIconButton,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
	ThumbnailPreviewTrigger,
	type createThumbnailPreviewHandle,
} from '@studio/ds';
import { SquarePenIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { useParams } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { describePreviewExpiry } from '@/data/live-preview';
import { getEnvironmentLabel, getSiteType, siteIcons } from '@/data/site-environment';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteConversations } from '@/data/queries/use-site-conversations';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useSidebarOpen } from '@/data/use-sidebar-collapsed';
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
	placeLabel,
	placeReorderKeys,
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
}: {
	rowLabel: string;
	placeLabel?: string;
	placeReorderKeys?: string;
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
	const note =
		expiry ??
		( ! placeLabel ? environment ?? ( hasNamesake ? __( 'Live' ) : undefined ) : undefined );
	const { draft } = useSiteChatDraft( site.id );
	const pendingChat =
		draft.pendingPrompt !== undefined && ! chats.some( ( chat ) => chat.id === draft.sessionId );
	const conversations = useSiteConversations( site, useSidebarOpen() && expanded );
	const activeConversationId = useParams( {
		strict: false,
		select: ( params ) => ( params.siteId === site.id ? params.conversationId : undefined ),
	} );
	const hasChats = chats.length > 0 || pendingChat || conversations.length > 0;
	const showChats = expanded && ( hasChats || loadError );
	const agentActivity = useSiteAgentActivity( row.sessionIds );
	const needsInput = ! expanded && agentActivity === 'pending-question';
	const highlighted =
		isContextActive ||
		( isChatActive &&
			( ! showChats ||
				( ! activeSessionId &&
					! pendingChat &&
					! conversations.some( ( { id } ) => id === activeConversationId ) ) ) );
	const actions = useLiveSiteActions( site, { onOpen: onSiteOpen } );
	const sectionMenu = <SiteSectionSubmenu siteIds={ [ site.id ] } pinned={ actions.pinned } />;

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
											render={ <button type="button" /> }
											aria-description={ note ?? __( 'Live site' ) }
											aria-current={ isChatActive || isContextActive ? 'page' : undefined }
											aria-pressed={ pressed }
											aria-keyshortcuts={ placeReorderKeys ?? itemProps?.[ 'data-reorder-keys' ] }
											data-place-reorder={ placeReorderKeys ? true : undefined }
											aria-expanded={ ! narrow && onToggle && hasChats ? showChats : undefined }
										>
											{ placeLabel ?? rowLabel }
										</SidebarMenuLabel>

										{ note && <span className={ styles.environment }>{ note }</span> }
									</div>
								</SidebarMenuButton>
							}
						>
							<LiveSiteMenuItems actions={ actions } sectionMenu={ sectionMenu } />
						</SiteRowMenu>
						{ narrow ? (
							onToggle &&
							( hasChats || loadError ) && (
								<SiteChatsToggle
									needsInput={ needsInput }
									name={ rowLabel }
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
								<SidebarIconButton
									icon={ <SquarePenIcon /> }
									label={ sprintf( __( 'New chat for %s' ), rowLabel ) }
									onClick={ actions.newChat }
								/>
								<SiteRowActionsMenu
									actions={ actions }
									open={ menuOpen === 'actions' }
									onOpenChange={ ( open ) => handleMenuChange( 'actions', open ) }
								>
									<LiveSiteMenuItems actions={ actions } sectionMenu={ sectionMenu } />
								</SiteRowActionsMenu>
							</SidebarMenuActions>
						) }
					</SidebarMenuRow>
				}
			/>
			{ actions.inviteDialog }
			{ actions.renameDialog }
			{ actions.removeDialog }
			{ showChats && (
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
									active: isChatActive && ! activeSessionId && ! activeConversationId,
							  }
							: undefined
					}
					conversations={ conversations }
					activeConversationId={ activeConversationId }
					onOpenDraft={ actions.newChat }
					onReorderChats={ ( ids ) => onReorderChats( row, ids ) }
					onSiteOpen={ onSiteOpen }
				/>
			) }
		</SidebarMenuItem>
	);
} );
