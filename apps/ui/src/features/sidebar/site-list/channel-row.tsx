import {
	Badge,
	Menu,
	NotificationDot,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
} from '@studio/ds';
import {
	ChatIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	HashIcon,
	SquarePenIcon,
	TriangleAlertIcon,
} from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { useSessionsNeedingInput } from '@/data/agent-runs/use-agent-run';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import {
	isSiteConversationUnread,
	useChannelConversations,
	useSiteConversation,
} from '@/data/queries/use-site-conversations';
import {
	canStartSiteChat,
	useOpenNewChat,
	useOpenSiteChat,
	useRevealSiteChat,
} from '@/data/use-open-site';
import { useSidebarOpen } from '@/data/use-sidebar-collapsed';
import { getSessionTitle } from '@/features/chats';
import {
	LiveSiteMenuItems,
	SiteSectionSubmenu,
	useLiveSiteActions,
	useSiteActions,
} from '@/features/sites';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { useRowPressed, useSelectableRow } from './selection';
import { SiteConversationRow } from './site-conversation-row';
import { getSiteRowName } from './site-order';
import { LocalRowMenuItems, SiteRowActionsMenu, SiteRowMenu } from './site-row-menu';
import styles from './style.module.css';
import type { SiteEntry } from './sidebar-collections';
import type { SiteDetails } from '@/data/core';
import type { SiteChannels } from '@studio/providers';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

const WEEK = 7 * 24 * 60 * 60 * 1000;
const INITIAL_COUNT = 5;
const PAGE_SIZE = 10;

type ChannelMenuProps = {
	site: SiteDetails;
	placeIds: string[];
	onSiteOpen?: () => void;
	trigger: ComponentProps< typeof SiteRowMenu >[ 'trigger' ];
	controls: ReactNode;
	threads: ReactNode;
};

function ChannelMenu( {
	actions,
	trigger,
	threads,
	controls,
	items,
}: Pick< ChannelMenuProps, 'threads' | 'trigger' | 'controls' > & {
	actions: ComponentProps< typeof SiteRowMenu >[ 'actions' ];
	items: ( close: () => void ) => ReactNode;
} ) {
	const [ menu, setMenu ] = useState< 'context' | 'actions' | null >( null );
	const contents = (
		<>
			{ threads }
			{ items( () => setMenu( null ) ) }
		</>
	);
	return (
		<>
			<SiteRowMenu
				actions={ actions }
				trigger={ trigger }
				open={ menu === 'context' }
				onOpenChange={ ( open ) => setMenu( open ? 'context' : null ) }
			>
				{ contents }
			</SiteRowMenu>
			<SidebarMenuActions className={ styles.channelActions } showOnHover data-reorder-exclude>
				{ controls }
				<SiteRowActionsMenu
					actions={ actions }
					open={ menu === 'actions' }
					onOpenChange={ ( open ) => setMenu( open ? 'actions' : null ) }
				>
					{ contents }
				</SiteRowActionsMenu>
			</SidebarMenuActions>
		</>
	);
}

function LocalChannelMenu( props: ChannelMenuProps ) {
	const actions = useSiteActions( props.site, { onOpen: props.onSiteOpen } );
	return (
		<>
			<ChannelMenu
				{ ...props }
				actions={ actions }
				items={ ( close ) => (
					<LocalRowMenuItems
						actions={ actions }
						closeMenu={ close }
						sectionMenu={
							<SiteSectionSubmenu siteIds={ props.placeIds } pinned={ actions.pinned } />
						}
					/>
				) }
			/>
			{ actions.dialogs }
		</>
	);
}

function LiveChannelMenu( props: ComponentProps< typeof LocalChannelMenu > ) {
	const actions = useLiveSiteActions( props.site, { onOpen: props.onSiteOpen } );
	return (
		<>
			<ChannelMenu
				{ ...props }
				actions={ actions }
				items={ () => (
					<LiveSiteMenuItems
						actions={ actions }
						sectionMenu={
							<SiteSectionSubmenu siteIds={ props.placeIds } pinned={ actions.pinned } />
						}
					/>
				) }
			/>
			{ actions.inviteDialog }
			{ actions.renameDialog }
			{ actions.removeDialog }
		</>
	);
}

export function ChannelRow( {
	entry,
	nativeChannels,
	placement,
	reorderIds,
	activeSiteId,
	activeSessionId,
	activeConversationId,
	selected,
	expanded,
	loadError,
	itemProps,
	onSelect,
	onToggle,
	onSiteOpen,
}: {
	entry: SiteEntry;
	nativeChannels: ReadonlyMap< string, SiteChannels | null | undefined >;
	placement: SiteDetails;
	reorderIds: string[];
	activeSiteId?: string;
	activeSessionId?: string;
	activeConversationId?: string;
	selected: boolean;
	expanded: boolean;
	loadError: boolean;
	itemProps?: ReorderableItemProps;
	onSelect: () => void;
	onToggle: () => void;
	onSiteOpen?: () => void;
} ) {
	const { site } = entry.primary;
	const name = getSiteRowName( site );
	const sites = entry.places.map( ( row ) => row.site );
	const placeIds = sites.map( ( place ) => place.id );
	const key = sitePinKey( placement.id );
	const selectable = useSelectableRow( key );
	const pressed = useRowPressed( key );
	const sidebarOpen = useSidebarOpen();
	const isPreview = !! itemProps?.[ 'data-reorder-preview' ];
	const belongsToChannel = ( siteId: string, id: string, channelId?: string ) => {
		const data = nativeChannels.get( siteId );
		if ( data?.addedThreads.some( ( thread ) => thread.id === id ) ) return true;
		const channels = data?.channels;
		return (
			!! channels?.length &&
			( !! channelId ||
				channels.some(
					( channel ) =>
						channel.mainConversationId === id ||
						channel.threads.some( ( thread ) => thread.id === id )
				) )
		);
	};
	const listedConversations = useChannelConversations( sites, sidebarOpen && ! isPreview );
	const conversations = listedConversations.filter(
		( { siteId, conversation } ) =>
			! belongsToChannel( siteId, conversation.id, conversation.channelId )
	);
	const unlistedConversationSite =
		activeConversationId &&
		! isPreview &&
		! listedConversations.some(
			( { siteId, conversation } ) =>
				siteId === activeSiteId && conversation.id === activeConversationId
		)
			? sites.find(
					( place ) =>
						place.id === activeSiteId &&
						!! place.agents?.length &&
						! belongsToChannel( place.id, activeConversationId )
			  )
			: undefined;
	const { data: unlistedConversation } = useSiteConversation(
		unlistedConversationSite,
		activeConversationId ?? ''
	);
	if (
		unlistedConversationSite &&
		unlistedConversation &&
		! belongsToChannel(
			unlistedConversationSite.id,
			unlistedConversation.id,
			unlistedConversation.channelId
		)
	) {
		conversations.push( {
			siteId: unlistedConversationSite.id,
			conversation: { id: unlistedConversation.id, updatedAt: unlistedConversation.updatedAt },
		} );
	}
	const waitingIds = useSessionsNeedingInput();
	const openNewChat = useOpenNewChat();
	const openSiteChat = useOpenSiteChat();
	const revealChat = useRevealSiteChat();
	const navigate = useNavigate();
	const [ count, setCount ] = useState( INITIAL_COUNT );
	const [ since, setSince ] = useState( () => Date.now() - WEEK );
	useEffect( () => {
		if ( ! expanded || isPreview ) return;
		const update = () => setSince( Date.now() - WEEK );
		update();
		const timer = setInterval( update, 60_000 );
		return () => clearInterval( timer );
	}, [ expanded, isPreview ] );
	const [ reopened, setReopened ] = useState< Record< string, number > >( {} );
	const draftSiteId = sites.find( ( place ) => place.id === activeSiteId )?.id ?? site.id;
	const { draft } = useSiteChatDraft( draftSiteId );
	const canStartChat = canStartSiteChat( site );
	const pendingChat =
		canStartChat &&
		draft.pendingPrompt !== undefined &&
		! entry.places.some( ( row ) => row.sessionIds.includes( draft.sessionId ?? '' ) );
	const newChat = ( siteId: string ) => {
		onSiteOpen?.();
		void openNewChat( siteId );
	};
	const threads = [
		...entry.places.flatMap( ( row ) =>
			row.chats
				.filter( ( chat ) => ! belongsToChannel( row.site.id, chat.id ) )
				.map( ( chat ) => ( {
					key: `chat:${ chat.id }`,
					title: getSessionTitle( chat ),
					updatedAt: chat.updatedAt,
					unread: !! chat.unread && chat.id !== activeSessionId,
					active: chat.id === activeSessionId,
					waiting: waitingIds.includes( chat.id ),
					open: () => void openSiteChat( row.site.id, chat.id ),
					render: () => (
						<ChatRow
							key={ chat.id }
							session={ chat }
							nested
							hideActions
							active={ chat.id === activeSessionId }
							onOpen={ onSiteOpen }
						/>
					),
				} ) )
		),
		...conversations.map( ( { siteId, conversation } ) => {
			const active = siteId === activeSiteId && conversation.id === activeConversationId;
			const key = `${ siteId }/${ conversation.id }`;
			return {
				key,
				title: conversation.title || __( 'Untitled conversation' ),
				updatedAt: conversation.updatedAt,
				unread: ! active && isSiteConversationUnread( siteId, conversation ),
				active,
				waiting: false,
				open: () => {
					revealChat( siteId );
					void navigate( {
						to: '/sites/$siteId/conversations/$conversationId',
						params: { siteId, conversationId: conversation.id },
					} );
				},
				render: () => (
					<SiteConversationRow
						key={ key }
						conversation={ conversation }
						siteId={ siteId }
						active={ active }
						onOpen={ onSiteOpen }
					/>
				),
			};
		} ),
	]
		.map( ( thread ) => ( { ...thread, time: Date.parse( thread.updatedAt ?? '' ) || 0 } ) )
		.sort( ( a, b ) => b.time - a.time );
	const recent = threads.filter( ( thread ) => thread.time >= since );
	const page = new Set( recent.slice( 0, count ).map( ( thread ) => thread.key ) );
	const visible = threads.filter(
		( thread ) =>
			thread.active ||
			thread.waiting ||
			page.has( thread.key ) ||
			( reopened[ thread.key ] ?? 0 ) >= since
	);
	const showThreads = expanded && ! isPreview && ! itemProps?.[ 'data-drag-source' ];
	const unread = ! showThreads && threads.some( ( thread ) => thread.unread );
	const waiting = ! showThreads && threads.some( ( thread ) => thread.waiting );
	const highlighted =
		selected &&
		( ! showThreads || ! ( pendingChat || visible.some( ( thread ) => thread.active ) ) );
	const RowMenu = placement.liveRemote ? LiveChannelMenu : LocalChannelMenu;
	const trigger = (
		<SidebarMenuButton
			{ ...selectable }
			className={ styles.channelButton }
			active={ highlighted && ! isPreview }
			aria-current={ highlighted ? 'page' : undefined }
			aria-pressed={ pressed }
			aria-expanded={ showThreads }
			aria-keyshortcuts={ itemProps?.[ 'data-reorder-keys' ] }
			onClick={ onSelect }
		>
			<HashIcon />
			<SidebarMenuLabel>{ name }</SidebarMenuLabel>
			{ unread && <NotificationDot position="inline" label={ __( 'Unread' ) } /> }
			{ waiting && (
				<Badge
					className={ styles.needsInputBadge }
					size="icon"
					variant="accent"
					role="status"
					aria-label={ __( 'WordPress Studio needs an answer.' ) }
				>
					<TriangleAlertIcon />
				</Badge>
			) }
		</SidebarMenuButton>
	);
	return (
		<SidebarMenuItem
			{ ...itemProps }
			className={ clsx( styles.site, itemProps?.className ) }
			data-place-ids={ reorderIds.length > 1 ? reorderIds.join( ',' ) : undefined }
		>
			<SidebarMenuRow className={ styles.channelRow }>
				{ isPreview ? (
					trigger
				) : (
					<>
						<RowMenu
							site={ placement }
							placeIds={ placeIds }
							onSiteOpen={ onSiteOpen }
							trigger={ trigger }
							controls={
								<>
									{ ( threads.length > 0 || pendingChat || loadError ) && (
										<SidebarIconButton
											icon={ showThreads ? <ChevronDownIcon /> : <ChevronRightIcon /> }
											label={ sprintf( __( 'Chats for %s' ), name ) }
											aria-expanded={ showThreads }
											onClick={ onToggle }
										/>
									) }
									{ canStartChat && (
										<SidebarIconButton
											icon={ <SquarePenIcon /> }
											label={ sprintf( __( 'New chat for %s' ), name ) }
											onClick={ () => newChat( site.id ) }
										/>
									) }
								</>
							}
							threads={
								threads.length > 0 && (
									<>
										<Menu.SubmenuRoot>
											<Menu.SubmenuTrigger>
												<ChatIcon />
												{ __( 'All chats' ) }
											</Menu.SubmenuTrigger>
											<Menu.SubmenuPopup>
												{ threads.map( ( thread ) => (
													<Menu.Item
														key={ thread.key }
														onClick={ () => {
															const openedAt = Date.now();
															setReopened( ( current ) => ( {
																...current,
																[ thread.key ]: openedAt,
															} ) );
															onSiteOpen?.();
															thread.open();
														} }
													>
														{ thread.title }
													</Menu.Item>
												) ) }
											</Menu.SubmenuPopup>
										</Menu.SubmenuRoot>
										<Menu.Separator />
									</>
								)
							}
						/>
					</>
				) }
			</SidebarMenuRow>
			{ showThreads && ( visible.length > 0 || pendingChat || loadError ) && (
				<div
					className={ clsx( styles.chats, styles.channelThreads ) }
					role="group"
					aria-label={ sprintf( __( '%s chats' ), name ) }
				>
					<SidebarMenu>
						{ pendingChat && (
							<SidebarMenuItem>
								<SidebarMenuButton
									inset
									active={ selected && ! activeSessionId && ! activeConversationId }
									onClick={ () => newChat( draftSiteId ) }
								>
									<SidebarMenuLabel className="studio-shimmer">
										{ draft.pendingPrompt?.trim() || __( 'New chat' ) }
									</SidebarMenuLabel>
								</SidebarMenuButton>
							</SidebarMenuItem>
						) }
						{ loadError && <RetryLoadingChats /> }
						{ visible.map( ( thread ) => thread.render() ) }
						{ recent.some( ( thread ) => ! visible.includes( thread ) ) && (
							<SidebarMenuItem>
								<SidebarMenuButton muted inset onClick={ () => setCount( count + PAGE_SIZE ) }>
									<SidebarMenuLabel>{ __( 'Show more' ) }</SidebarMenuLabel>
								</SidebarMenuButton>
							</SidebarMenuItem>
						) }
					</SidebarMenu>
				</div>
			) }
		</SidebarMenuItem>
	);
}
