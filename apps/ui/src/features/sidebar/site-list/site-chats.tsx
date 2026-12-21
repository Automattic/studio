import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuLabel } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getSessionTitle } from '@/features/chats';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { mergeVisibleOrder } from './sidebar-collections';
import { SidebarReorderableList } from './sidebar-reorderable-list';
import { mergeByActivity } from './site-conversation-list';
import { RetryLoadingSiteConversations, SiteConversationRow } from './site-conversation-row';
import styles from './style.module.css';
import type { AiSessionSummary, SiteConversationSummary, SiteDetails } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

// Chats listed at first under a site, and how many more each Show more adds.
const CHATS_INITIAL_COUNT = 5;
const CHATS_PAGE_SIZE = 10;

interface SiteConversationsList {
	items: SiteConversationSummary[];
	error?: string;
	onRetry: () => void;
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
	onOpenDraft,
	onReorderChats,
	onSiteOpen,
	siteConversations,
}: {
	site: SiteDetails;
	chats: AiSessionSummary[];
	loadError: boolean;
	reorderable: boolean;
	activeSessionId?: string;
	revealChatId?: string;
	pendingChat?: { label: string; active: boolean };
	onOpenDraft: () => void;
	onReorderChats: ( ids: string[] ) => void | Promise< unknown >;
	onSiteOpen?: () => void;
	siteConversations?: SiteConversationsList;
} ) {
	const merged = siteConversations?.items.length
		? mergeByActivity( chats, siteConversations.items )
		: undefined;
	const list = merged ?? chats;
	// Include the active chat when unfolding, even if site conversations arrive later.
	const [ initialActiveId ] = useState( activeSessionId );
	const countThrough = ( id?: string ) => list.findIndex( ( item ) => item.id === id ) + 1;
	const [ visibleCount, setVisibleCount ] = useState( () =>
		Math.max( CHATS_INITIAL_COUNT, countThrough( activeSessionId ) )
	);
	if ( revealChatId ) {
		const count = countThrough( revealChatId );
		if ( count > visibleCount ) setVisibleCount( count );
	}
	const shownCount = merged
		? Math.max( visibleCount, countThrough( initialActiveId ) )
		: visibleCount;
	const visibleChats = chats.slice( 0, shownCount );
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
		list.length > shownCount ? (
			<SidebarMenuItem>
				<SidebarMenuButton
					muted
					inset
					onClick={ () => setVisibleCount( shownCount + CHATS_PAGE_SIZE ) }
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
			{ siteConversations?.error ? (
				<SidebarMenu>
					<RetryLoadingSiteConversations
						message={ siteConversations.error }
						onRetry={ siteConversations.onRetry }
					/>
				</SidebarMenu>
			) : null }
			{ merged ? (
				<SidebarMenu>
					{ merged
						.slice( 0, shownCount )
						.map( ( item ) =>
							item.kind === 'chat' ? (
								renderChat( item.session )
							) : (
								<SiteConversationRow
									key={ item.id }
									siteId={ site.id }
									conversation={ item.conversation }
									onOpen={ onSiteOpen }
								/>
							)
						) }
					{ showMore }
				</SidebarMenu>
			) : reorderable ? (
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
		</div>
	);
}
