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
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useIsSiteStarting, useIsSiteStopping, useSiteOperation } from '@/data/queries/use-sites';
import { useOpenSite } from '@/data/use-open-site';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getStagedAnnotations } from '@/features/annotations';
import { getComposerDraft } from '@/features/composer';
import { XdebugIcon } from '@/features/sidebar/xdebug-icon';
import { useSiteActions } from '@/features/sites';
import { useRowPressed, useSelectableRow } from './selection';
import { memoRow } from './sidebar-reorderable-list';
import { SiteChats } from './site-chats';
import { SiteRowMenu } from './site-row-menu';
import { getSiteStatus } from './site-status';
import { SiteStatusButton } from './site-status-button';
import styles from './style.module.css';
import type { SiteRow } from './sidebar-collections';
import type { AiSessionSummary } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

export const SiteSection = memoRow( function SiteSection( {
	row,
	thumbnailPreview,
	chats,
	isChatActive,
	isContextActive,
	activeSessionId,
	expanded,
	loadError,
	reorderable,
	onOpen,
	onReorderChats,
	onSiteOpen,
	itemProps,
}: {
	row: SiteRow;
	thumbnailPreview: ReturnType< typeof createThumbnailPreviewHandle< string > >;
	// The site's chats listed under its row, in order.
	chats: AiSessionSummary[];
	isChatActive: boolean;
	isContextActive: boolean;
	activeSessionId?: string;
	// Lists the site's chats under its row.
	expanded: boolean;
	loadError: boolean;
	reorderable: boolean;
	// Folds or unfolds the chats, then schedules opening another site's workspace.
	onOpen?: ( siteId: string, openSite?: () => void ) => void;
	onReorderChats: ( row: SiteRow, ids: string[] ) => void | Promise< unknown >;
	onSiteOpen?: () => void;
	// Drag handling, when the row is in a reorderable list.
	itemProps?: ReorderableItemProps;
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
	const navigate = useNavigate();
	const sectionRef = useRef< HTMLLIElement >( null );
	const isActive = isChatActive || isContextActive;
	const { draft } = useSiteChatDraft( site.id );
	const pendingChat =
		draft.pendingPrompt !== undefined && ! chats.some( ( chat ) => chat.id === draft.sessionId );
	const showChats = expanded && ( chats.length > 0 || pendingChat || loadError );
	const agentActivity = useSiteAgentActivity( row.sessionIds );
	const needsInput = ! expanded && agentActivity === 'pending-question';
	// Highlighted, with its actions showing, unless its open chat is listed under it.
	const highlighted =
		( isChatActive && ( ! showChats || ( ! activeSessionId && ! pendingChat ) ) ) ||
		isContextActive;
	// Keep the active site visible — e.g. when launch restores a site that
	// sits below the sidebar's fold. `nearest` no-ops when already visible.
	const isPreview = !! itemProps?.[ 'data-reorder-preview' ];
	useEffect( () => {
		if ( isActive && ! isPreview ) {
			sectionRef.current?.scrollIntoView?.( { block: 'nearest' } );
		}
	}, [ isActive, isPreview ] );
	const isStarting = useIsSiteStarting( site.id );
	const isStopping = useIsSiteStopping( site.id );
	const operation = useSiteOperation( site );
	const status = getSiteStatus( site, isStarting, isStopping, operation );
	const openSite = useOpenSite( { animateSelection: ! ( onOpen && isActive && expanded ) } );
	const preview = useSessionPreviewActions();
	const runLayoutTransition = useUserWorkspaceLayoutTransition( site.id );
	const handleOpenSite = () => {
		if ( onOpen ) {
			onOpen( site.id, isChatActive ? undefined : () => openSite( site ) );
			return;
		}
		onSiteOpen?.();
		openSite( site );
	};
	const handleStartSite = () => {
		if ( ! isActive ) handleOpenSite();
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
						data-needs-input={ needsInput || undefined }
						onClick={ handleOpenSite }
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
								aria-current={ isChatActive ? 'page' : undefined }
								aria-pressed={ pressed }
								aria-expanded={
									onOpen && ( chats.length > 0 || pendingChat ) ? showChats : undefined
								}
							>
								{ siteName }
							</SidebarMenuLabel>
						</div>
					</SidebarMenuButton>
				}
			/>
			{ ! isPreview && (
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
						label={ sprintf( __( 'New chat for %s' ), siteName ) }
						onClick={ () => {
							onSiteOpen?.();
							const draft = getComposerDraft( `site:${ site.id }` );
							const shown = preview?.current();
							const hideChat =
								isChatActive &&
								! activeSessionId &&
								!! site.running &&
								shown?.siteId === site.id &&
								shown.open &&
								! shown.chatHiddenBySiteId[ site.id ] &&
								! draft.text &&
								draft.attachments.length === 0 &&
								getStagedAnnotations( site.id ).length === 0;
							runLayoutTransition( () => {
								preview?.setChatHidden( hideChat, site.id );
								if ( ! hideChat ) {
									return navigate( {
										to: '/sites/$siteId/new',
										params: { siteId: site.id },
									} );
								}
							} );
						} }
					/>
					<SiteStatusButton
						menuOpen={ openMenu === 'actions' }
						onMenuOpenChange={ ( open ) => handleMenuChange( 'actions', open ) }
						actions={ actions }
						isStarting={ isStarting }
						isStopping={ isStopping }
					/>
				</SidebarMenuActions>
			) }
		</SidebarMenuRow>
	);

	return (
		<SidebarMenuItem
			{ ...itemProps }
			ref={ sectionRef }
			className={ clsx( styles.site, itemProps?.className ) }
		>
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
				onOpenDraft={ () => {
					onSiteOpen?.();
					runLayoutTransition( () => {
						preview?.setChatHidden( false, site.id );
						return navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } );
					} );
				} }
				onReorderChats={ ( ids ) => onReorderChats( row, ids ) }
				onSiteOpen={ onSiteOpen }
			/>
		</SidebarMenuItem>
	);
} );
