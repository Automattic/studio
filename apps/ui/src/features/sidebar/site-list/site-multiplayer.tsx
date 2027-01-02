import {
	Menu,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
} from '@studio/ds';
import { ArchiveIcon, ChevronDownIcon, ChevronRightIcon } from '@studio/ds/icons';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useState } from 'react';
import {
	isChannelMainUnread,
	isSiteConversationUnread,
	useCachedSiteConversation,
	usePreloadRecentConversations,
	useSiteBotChats,
	useSiteChannels,
} from '@/data/queries/use-site-conversations';
import { useNotifyThreadReplies, useSiteMentions } from '@/data/queries/use-site-mentions';
import { useSidebarOpen } from '@/data/use-sidebar-collapsed';
import { useRevealSiteChat } from '@/data/use-open-site';
import { AttentionMark } from './attention-mark';
import { ChatRow, RetryLoading } from './chat-row';
import { isActiveSince, NativeChannelRow } from './native-channel-row';
import { SiteConversationRow } from './site-conversation-row';
import styles from './style.module.css';
import { useBulkChatActions } from './use-bulk-chat-actions';
import type { AiSessionSummary, SiteConversationSummary, SiteDetails } from '@/data/core';
import type { SiteChannel, SiteMention } from '@studio/providers';

const WEEK = 7 * 24 * 60 * 60 * 1000;

type SiteContent = {
	channels: SiteChannel[];
	addedThreads: SiteConversationSummary[];
	botChats: SiteConversationSummary[];
	activeThread?: { channelId: string; conversation: SiteConversationSummary };
	// The open conversation, unless the preview covers it.
	viewedId?: string;
	mentions?: SiteMention[];
	// Loads again what couldn't load.
	retry?: () => void;
	hasItems: boolean;
	hasActiveConversation: boolean;
	unread: boolean;
	mentioned: boolean;
	canCreateChannel: boolean;
	// Channels only list threads active after this.
	since: number;
};

export function useSidebarMultiplayer( {
	sites: allSites,
	siteIds,
	active,
	sessions,
	siteId,
	conversationId,
	chatHidden,
}: {
	sites: SiteDetails[];
	// The sites the sidebar shows, when that's not all of them.
	siteIds?: ReadonlySet< string >;
	active: boolean;
	sessions?: AiSessionSummary[];
	siteId?: string;
	conversationId?: string;
	// The preview covers the open conversation.
	chatHidden: boolean;
} ) {
	const showing = useSidebarOpen() && active;
	const sites = siteIds ? allSites.filter( ( { id } ) => siteIds.has( id ) ) : allSites;
	const [ since, setSince ] = useState( () => Date.now() - WEEK );
	useEffect( () => {
		if ( ! showing ) return;
		const update = () => setSince( Date.now() - WEEK );
		update();
		const timer = setInterval( update, 60_000 );
		return () => clearInterval( timer );
	}, [ showing ] );
	const notifyThreadReplies = useNotifyThreadReplies( chatHidden );
	const listings = useSiteChannels(
		notifyThreadReplies ? allSites : sites,
		showing,
		notifyThreadReplies
	);
	// Alerts keep refreshing even when the sidebar or the site's organization is hidden.
	const { mentions, notifyReplies } = useSiteMentions(
		allSites.filter( ( { id, agents, hasChannels } ) => {
			const listing = listings.get( id )?.data;
			return listing
				? listing.channels.length || listing.addedThreads.length
				: agents?.length || hasChannels;
		} ),
		chatHidden
	);
	const botChats = useSiteBotChats(
		( notifyReplies ? allSites : sites ).filter( ( site ) => site.agents?.length ),
		showing,
		sessions,
		notifyReplies
	);
	const cached = useCachedSiteConversation( siteId, conversationId );
	const siteContent = new Map< string, SiteContent >();
	let activeChannelId: string | undefined;
	for ( const site of sites ) {
		const { data: listing, retry: retryChannels } = listings.get( site.id ) ?? {};
		const { conversations = [], retry: retryChats } = botChats.get( site.id ) ?? {};
		const { channels = [], addedThreads = [] } = listing ?? {};
		const activeId = site.id === siteId ? conversationId : undefined;
		const viewedId = chatHidden ? undefined : activeId;
		const activeConversation = activeId ? cached : undefined;
		const channelConversations = new Set( [
			...addedThreads.map( ( { id } ) => id ),
			...channels.flatMap( ( channel ) => [
				channel.mainConversationId,
				...channel.threads.map( ( { id } ) => id ),
			] ),
		] );
		const isBotChat = ( conversation: SiteConversationSummary ) =>
			! channelConversations.has( conversation.id ) &&
			( ! channels.length || ! conversation.channelId );
		const chats = conversations.filter( isBotChat );
		let activeThread: SiteContent[ 'activeThread' ];
		if ( activeId ) {
			activeChannelId = channels.find(
				( channel ) =>
					channel.id === activeConversation?.channelId ||
					channel.mainConversationId === activeId ||
					channel.threads.some( ( thread ) => thread.id === activeId )
			)?.id;
			if ( activeConversation && ! activeConversation.isMain && activeChannelId ) {
				activeThread = { channelId: activeChannelId, conversation: activeConversation };
			} else if (
				activeConversation &&
				site.agents?.length &&
				! activeChannelId &&
				isBotChat( activeConversation ) &&
				! chats.some( ( chat ) => chat.id === activeId )
			) {
				chats.unshift( activeConversation );
			}
		}
		const siteMentions = mentions.get( site.id );
		const unreadThread = ( thread: SiteConversationSummary ) =>
			thread.id !== viewedId && isSiteConversationUnread( site.id, thread, true );
		siteContent.set( site.id, {
			channels,
			addedThreads,
			botChats: chats,
			activeThread,
			viewedId,
			mentions: siteMentions,
			retry:
				retryChannels || retryChats
					? () => {
							retryChannels?.();
							retryChats?.();
					  }
					: undefined,
			hasItems: !! (
				channels.length ||
				addedThreads.length ||
				chats.length ||
				retryChannels ||
				retryChats
			),
			hasActiveConversation:
				!! activeId &&
				( !! activeChannelId ||
					addedThreads.some( ( thread ) => thread.id === activeId ) ||
					chats.some( ( chat ) => chat.id === activeId ) ),
			unread:
				channels.some(
					( channel ) =>
						( channel.mainConversationId !== viewedId &&
							isChannelMainUnread( site.id, channel ) ) ||
						channel.threads.some(
							( thread ) => isActiveSince( thread, since ) && unreadThread( thread )
						)
				) ||
				addedThreads.some( unreadThread ) ||
				chats.some( ( chat ) => chat.id !== viewedId && isSiteConversationUnread( site.id, chat ) ),
			mentioned: !! siteMentions?.some( ( mention ) => mention.conversationId !== viewedId ),
			canCreateChannel: !! listing && !! ( site.agents?.length || channels.length ),
			since,
		} );
	}
	return { siteContent, activeChannelId, since };
}

// Loads the chats someone is most likely to open next, of the sites that show theirs.
export function usePreloadRecentChats(
	sites: SiteDetails[],
	siteContent: ReadonlyMap< string, SiteContent >,
	revealed: ReadonlySet< string >,
	active: boolean
) {
	const showing = useSidebarOpen() && active;
	usePreloadRecentConversations(
		( showing ? sites : [] ).flatMap( ( site ) => {
			const content = revealed.has( site.id ) ? siteContent.get( site.id ) : undefined;
			if ( ! content ) return [];
			const native = [
				...content.channels.flatMap( ( { mainConversationId, mainActivityAt, threads } ) => [
					...( mainConversationId
						? [ { id: mainConversationId, updatedAt: mainActivityAt ?? undefined } ]
						: [] ),
					...threads,
				] ),
				...content.addedThreads,
			];
			return [
				...native.map( ( { id, updatedAt } ) => ( { site, id, updatedAt, native: true } ) ),
				...content.botChats.map( ( { id, updatedAt } ) => ( {
					site,
					id,
					updatedAt,
					native: false,
				} ) ),
			];
		} )
	);
}

export function SiteMultiplayer( {
	site,
	name,
	content,
	activeId,
	expandedChannels,
	onChannelExpand,
	onOpen,
	chats,
	activeSessionId,
}: {
	site: SiteDetails;
	name: string;
	content: SiteContent;
	activeId?: string;
	expandedChannels: ReadonlySet< string >;
	onChannelExpand: ( id: string, open: boolean ) => void;
	onOpen?: () => void;
	chats: AiSessionSummary[];
	activeSessionId?: string;
} ) {
	const revealChat = useRevealSiteChat();
	const openChat = () => {
		revealChat( site.id );
		onOpen?.();
	};
	return (
		<SidebarMenu
			className={ styles.siteConversations }
			data-reorder-exclude
			aria-label={ sprintf(
				/* translators: %s: site name. */ __( 'Channels and chats for %s' ),
				name
			) }
		>
			{ content.channels.map( ( channel ) => {
				const expanded = expandedChannels.has( `${ site.id }/channel/${ channel.id }` );
				return (
					<NativeChannelRow
						key={ channel.id }
						site={ site }
						channel={ channel }
						activeId={ activeId }
						viewedId={ content.viewedId }
						activeThread={
							activeId && content.activeThread?.channelId === channel.id
								? content.activeThread.conversation
								: undefined
						}
						mentions={ content.mentions }
						since={ content.since }
						expanded={ expanded }
						onToggle={ () => onChannelExpand( channel.id, ! expanded ) }
						onExpand={ () => onChannelExpand( channel.id, true ) }
						onOpen={ onOpen }
					/>
				);
			} ) }
			{ content.addedThreads.map( ( thread ) => (
				<SiteConversationRow
					key={ `thread:${ thread.id }` }
					siteId={ site.id }
					conversation={ thread }
					mentioned={ content.mentions?.some(
						( mention ) => mention.conversationId === thread.id
					) }
					active={ activeId === thread.id }
					viewed={ content.viewedId === thread.id }
					onOpen={ openChat }
					thread
					standalone
				/>
			) ) }
			<EarlierChats
				chats={ chats }
				activeSessionId={ activeSessionId }
				onOpen={ onOpen }
				active={ content.botChats.some( ( chat ) => chat.id === activeId ) }
				mentioned={ content.botChats.some(
					( chat ) =>
						chat.id !== activeId &&
						content.mentions?.some( ( mention ) => mention.conversationId === chat.id )
				) }
				unread={ content.botChats.some(
					( chat ) => chat.id !== content.viewedId && isSiteConversationUnread( site.id, chat )
				) }
				extra={ content.botChats.map( ( chat ) => (
					<SiteConversationRow
						key={ `chat:${ chat.id }` }
						siteId={ site.id }
						conversation={ chat }
						mentioned={ content.mentions?.some(
							( mention ) => mention.conversationId === chat.id
						) }
						active={ activeId === chat.id }
						viewed={ content.viewedId === chat.id }
						onOpen={ openChat }
						standalone
					/>
				) ) }
			/>
			{ content.retry && (
				<RetryLoading label={ __( 'Retry loading site chats' ) } onRetry={ content.retry } />
			) }
		</SidebarMenu>
	);
}

export function EarlierChats( {
	chats,
	activeSessionId,
	onOpen,
	extra = [],
	active,
	mentioned = false,
	unread,
}: {
	chats: AiSessionSummary[];
	activeSessionId?: string;
	onOpen?: () => void;
	extra?: React.ReactNode[];
	active?: boolean;
	mentioned?: boolean;
	unread?: boolean;
} ) {
	const selected = active || chats.some( ( chat ) => chat.id === activeSessionId );
	const [ expanded, setExpanded ] = useState( !! selected );
	useEffect( () => {
		if ( selected ) setExpanded( true );
	}, [ selected ] );
	const chatIds = chats.map( ( chat ) => chat.id );
	const working = useSiteAgentActivity( chatIds );
	const { archive, archiveBlocked, archiveLabel } = useBulkChatActions( chatIds, chats );
	const [ menuOpen, setMenuOpen ] = useState( false );
	if ( ! chats.length && ! extra.length ) return null;
	const heading = (
		<SidebarMenuButton aria-expanded={ expanded } onClick={ () => setExpanded( ! expanded ) }>
			{ expanded ? <ChevronDownIcon /> : <ChevronRightIcon /> }
			<SidebarMenuLabel className={ working !== 'idle' ? 'studio-shimmer' : undefined }>
				{ __( 'Earlier chats' ) }
			</SidebarMenuLabel>
			{ ! expanded && (
				<AttentionMark
					mentioned={ mentioned }
					unread={ unread || chats.some( ( chat ) => chat.unread && chat.id !== activeSessionId ) }
				/>
			) }
		</SidebarMenuButton>
	);
	return (
		<SidebarMenuItem>
			{ chats.length ? (
				<Menu.ContextMenuRoot open={ menuOpen } onOpenChange={ setMenuOpen }>
					<Menu.ContextMenuTrigger render={ heading } />
					<Menu.ContextPopup>
						<Menu.Item
							destructive
							disabled={ archiveBlocked }
							onClick={ () => {
								setMenuOpen( false );
								archive();
							} }
						>
							<ArchiveIcon />
							{ archiveLabel }
						</Menu.Item>
					</Menu.ContextPopup>
				</Menu.ContextMenuRoot>
			) : (
				heading
			) }
			{ expanded && (
				<SidebarMenu className={ styles.channelThreads }>
					{ chats.map( ( chat ) => (
						<ChatRow
							key={ chat.id }
							session={ chat }
							active={ chat.id === activeSessionId }
							nested
							onOpen={ onOpen }
						/>
					) ) }
					{ extra }
				</SidebarMenu>
			) }
		</SidebarMenuItem>
	);
}
