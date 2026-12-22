import { ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon } from '@studio/ds/icons';
import {
	SidebarMenuActions,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getSessionTitle } from '@/features/chats';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { mergeVisibleOrder } from './sidebar-collections';
import { SidebarReorderableList } from './sidebar-reorderable-list';
import { SiteConversationRow } from './site-conversation-row';
import styles from './style.module.css';
import type { AiSessionSummary, SiteConversationSummary, SiteDetails } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

// Chats listed at first under a site, and how many more each Show more adds.
const CHATS_INITIAL_COUNT = 5;
const CHATS_PAGE_SIZE = 10;

export function SiteChatsToggle( {
	name,
	needsInput,
	expanded,
	onToggle,
}: {
	name: string;
	needsInput: boolean;
	expanded: boolean;
	onToggle: () => void;
} ) {
	return (
		<SidebarMenuActions data-reorder-exclude>
			<SidebarIconButton
				highlightOnToggle={ false }
				label={ sprintf( /* translators: %s: site name. */ __( 'Chats for %s' ), name ) }
				aria-expanded={ expanded }
				aria-description={ needsInput ? __( 'WordPress Studio needs an answer.' ) : undefined }
				icon={
					needsInput ? <TriangleAlertIcon /> : expanded ? <ChevronDownIcon /> : <ChevronRightIcon />
				}
				onClick={ onToggle }
			/>
		</SidebarMenuActions>
	);
}

// The chats listed under a site's row.
export function SiteChats( {
	site,
	chats,
	loadError,
	reorderable,
	activeSessionId,
	revealChatId,
	pendingChat,
	conversations = [],
	activeConversationId,
	onOpenDraft,
	onReorderChats,
	onSiteOpen,
}: {
	site: SiteDetails;
	chats: AiSessionSummary[];
	loadError: boolean;
	reorderable: boolean;
	activeSessionId?: string;
	revealChatId?: string;
	pendingChat?: { label: string; active: boolean };
	// The conversations the site's own agent keeps on the site.
	conversations?: SiteConversationSummary[];
	activeConversationId?: string;
	onOpenDraft: () => void;
	onReorderChats: ( ids: string[] ) => void | Promise< unknown >;
	onSiteOpen?: () => void;
} ) {
	// Include the active chat when unfolding. Only Show more or Show in site
	// should change the list's height after that.
	const countThrough = ( id?: string ) => chats.findIndex( ( chat ) => chat.id === id ) + 1;
	const [ visibleCount, setVisibleCount ] = useState( () =>
		Math.max( CHATS_INITIAL_COUNT, countThrough( activeSessionId ) )
	);
	if ( revealChatId ) {
		const count = countThrough( revealChatId );
		if ( count > visibleCount ) setVisibleCount( count );
	}
	const visibleChats = chats.slice( 0, visibleCount );
	const renderChat = ( session: AiSessionSummary, itemProps?: ReorderableItemProps ) => (
		<ChatRow
			key={ session.id }
			session={ session }
			active={ session.id === activeSessionId }
			nested
			onOpen={ onSiteOpen }
			itemProps={ itemProps }
		/>
	);
	const showMore =
		chats.length > visibleCount ? (
			<SidebarMenuItem>
				<SidebarMenuButton
					muted
					inset
					onClick={ () => setVisibleCount( visibleCount + CHATS_PAGE_SIZE ) }
				>
					<SidebarMenuLabel>{ __( 'Show more' ) }</SidebarMenuLabel>
				</SidebarMenuButton>
			</SidebarMenuItem>
		) : null;

	return (
		<div
			role="group"
			aria-label={ sprintf(
				/* translators: %s: site name. */
				__( '%s chats' ),
				getSiteDisplayName( site.name )
			) }
			className={ styles.chats }
		>
			{ pendingChat ? (
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton
							inset
							active={ pendingChat.active }
							aria-current={ pendingChat.active ? 'page' : undefined }
							onClick={ onOpenDraft }
						>
							<SidebarMenuLabel className="studio-shimmer">
								{ pendingChat.label.trim() || __( 'New chat' ) }
							</SidebarMenuLabel>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			) : null }
			{ loadError ? (
				<SidebarMenu>
					<RetryLoadingChats />
				</SidebarMenu>
			) : null }
			{ reorderable ? (
				<SidebarReorderableList
					reorderOnDrag
					items={ visibleChats }
					getItemId={ ( session ) => session.id }
					getItemLabel={ getSessionTitle }
					renderItem={ renderChat }
					onReorder={ ( ids ) =>
						onReorderChats(
							mergeVisibleOrder(
								chats.map( ( session ) => session.id ),
								ids
							)
						)
					}
				>
					{ showMore }
				</SidebarReorderableList>
			) : (
				<SidebarMenu>
					{ visibleChats.map( ( session ) => renderChat( session ) ) }
					{ showMore }
				</SidebarMenu>
			) }
			{ conversations.length > 0 ? (
				<SidebarMenu>
					{ conversations.map( ( conversation ) => (
						<SiteConversationRow
							key={ conversation.id }
							siteId={ site.id }
							conversation={ conversation }
							active={ conversation.id === activeConversationId }
							onOpen={ onSiteOpen }
						/>
					) ) }
				</SidebarMenu>
			) : null }
		</div>
	);
}
