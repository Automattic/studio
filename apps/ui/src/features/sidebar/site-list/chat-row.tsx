import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import {
	Badge,
	SidebarIconButton,
	Menu,
	NotificationDot,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	Spinner,
	VisuallyHidden,
} from '@studio/ds';
import {
	ArchiveIcon,
	ChatIcon,
	EllipsisVerticalIcon,
	GlobeIcon,
	TriangleAlertIcon,
} from '@studio/ds/icons';
import { useNavigate, useParams } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useState } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { useSessions } from '@/data/queries/use-sessions';
import { chatPinKey } from '@/data/queries/use-sidebar-pins';
import { useSites } from '@/data/queries/use-sites';
import { useRevealSiteChat } from '@/data/use-open-site';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { ChatActionsMenuItems, useChatActions, getSessionTitle } from '@/features/chats';
import { BulkMenu, useIsBulkTarget, useRowPressed, useSelectableRow } from './selection';
import styles from './style.module.css';
import type { AiSessionSummary } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

export function RetryLoading( { label, onRetry }: { label: string; onRetry: () => void } ) {
	return (
		<SidebarMenuItem>
			<SidebarMenuButton onClick={ onRetry }>
				<SidebarMenuLabel>{ label }</SidebarMenuLabel>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}

export function RetryLoadingChats() {
	const { refetch } = useSessions();
	return <RetryLoading label={ __( 'Retry loading chats' ) } onRetry={ () => void refetch() } />;
}

export function ChatRow( {
	session,
	active,
	nested = false,
	navigation = 'site',
	siteName,
	onOpen,
	onShowInSite,
	itemProps,
}: {
	session: AiSessionSummary;
	active: boolean;
	// Under its site the row indents to the site's name and drops its icon.
	nested?: boolean;
	// Keeps the open chat's actions hidden until the row is hovered or focused.
	navigation?: 'recent' | 'pinned' | 'site';
	// Away from its site, the row names it in a tooltip.
	siteName?: string;
	onOpen?: () => void;
	onShowInSite?: ( siteId: string ) => void;
	// Drag handling, when the row is in a reorderable list.
	itemProps?: ReorderableItemProps;
} ) {
	const navigate = useNavigate();
	const revealChat = useRevealSiteChat();
	const { data: sites } = useSites();
	const ownerId = session.ownerSiteId ?? findAiSessionOwnerSite( sites, session )?.id;
	const runLayoutTransition = useUserWorkspaceLayoutTransition( ownerId );
	const isCurrentChat = useParams( {
		strict: false,
		select: ( params ) => params.sessionId === session.id,
	} );
	const activity = useSiteAgentActivity( [ session.id ] );
	const actions = useChatActions( session, navigation );
	const selectable = useSelectableRow( chatPinKey( session.id ) );
	const bulk = useIsBulkTarget( chatPinKey( session.id ) );
	const pressed = useRowPressed( chatPinKey( session.id ) );
	const [ menuOpen, setMenuOpen ] = useState( false );
	const titleId = useId();
	const isPreview = !! itemProps?.[ 'data-reorder-preview' ];
	const title = getSessionTitle( session );
	const needsInput = activity === 'pending-question';

	const openChat = ( source: typeof navigation ) => {
		runLayoutTransition( () => {
			if ( ownerId ) revealChat( ownerId );
			return navigate( {
				to: '/sessions/$sessionId',
				params: { sessionId: session.id },
				state: { chatNavigation: source },
			} );
		} );
	};
	const menuItems = (
		<ChatActionsMenuItems actions={ actions }>
			{ ownerId && onShowInSite && (
				<Menu.Item
					onClick={ () => {
						onShowInSite( ownerId );
						openChat( 'site' );
					} }
				>
					<GlobeIcon />
					{ __( 'Show in site' ) }
				</Menu.Item>
			) }
		</ChatActionsMenuItems>
	);

	return (
		<>
			<Menu.ContextMenuRoot open={ menuOpen } onOpenChange={ setMenuOpen }>
				<Menu.ContextMenuTrigger
					render={
						<SidebarMenuItem { ...itemProps } { ...selectable } { ...actions.shortcuts }>
							<SidebarMenuButton
								active={ active && ! isPreview }
								aria-keyshortcuts={ itemProps?.[ 'data-reorder-keys' ] }
								inset={ nested }
								className={ needsInput ? styles.chatNeedsInput : undefined }
								aria-current={ active ? 'page' : undefined }
								aria-pressed={ pressed }
								tooltip={
									siteName
										? sprintf(
												/* translators: 1: chat title, 2: the chat's site. */
												__( '%1$s — %2$s' ),
												title,
												siteName
										  )
										: undefined
								}
								onClick={ () => {
									onOpen?.();
									openChat( navigation );
								} }
							>
								{ nested ? null : <ChatIcon /> }
								{ actions.working ? <VisuallyHidden>{ __( 'Working…' ) }</VisuallyHidden> : null }
								<SidebarMenuLabel
									id={ titleId }
									className={ actions.working ? 'studio-shimmer' : undefined }
								>
									{ title }
								</SidebarMenuLabel>
								{ session.unread && ! isCurrentChat ? (
									<NotificationDot
										position={ needsInput || actions.archiveBlocked ? 'inline' : 'end' }
										label={ __( 'Unread' ) }
									/>
								) : null }
								{ needsInput ? (
									<Badge
										className={ styles.needsInputBadge }
										size="icon"
										variant="accent"
										role="status"
										aria-label={ __( 'WordPress Studio needs an answer.' ) }
									>
										<TriangleAlertIcon />
									</Badge>
								) : null }
							</SidebarMenuButton>
							{ needsInput || isPreview ? null : (
								<SidebarMenuActions
									className={ styles.chatActions }
									showOnHover={ ! actions.archiveBlocked && ! active }
									data-reorder-exclude
								>
									{ ! actions.archiveBlocked && (
										<SidebarIconButton
											icon={ <ArchiveIcon /> }
											label={ __( 'Archive chat' ) }
											onClick={ actions.archive }
										/>
									) }
									<Menu.Root modal={ false }>
										<Menu.Trigger
											render={
												<SidebarIconButton
													icon={
														actions.archiveBlocked ? (
															<Spinner aria-hidden="true" />
														) : (
															<EllipsisVerticalIcon />
														)
													}
													label={ __( 'More chat actions' ) }
													aria-describedby={ titleId }
												/>
											}
										/>
										<Menu.Popup side="bottom" align="start" { ...actions.shortcuts }>
											{ menuItems }
										</Menu.Popup>
									</Menu.Root>
								</SidebarMenuActions>
							) }
						</SidebarMenuItem>
					}
				/>
				{ bulk ? (
					<BulkMenu onClose={ () => setMenuOpen( false ) } />
				) : (
					<Menu.ContextPopup { ...actions.shortcuts }>{ menuItems }</Menu.ContextPopup>
				) }
			</Menu.ContextMenuRoot>
			{ actions.renameDialog }
		</>
	);
}
