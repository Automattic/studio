import {
	CollapsiblePanel,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getSessionTitle } from '@/features/chats';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { RetryLoadingSiteConversations, SiteConversationRow } from './site-conversation-row';
import { mergeVisibleOrder } from './sidebar-collections';
import { SidebarReorderableList } from './sidebar-reorderable-list';
import styles from './style.module.css';
import type { AiSessionSummary, SiteConversationSummary, SiteDetails } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

// Chats listed at first under a site, and how many more each Show more adds.
const CHATS_INITIAL_COUNT = 5;
const CHATS_PAGE_SIZE = 10;

// What the site's agent recorded on the site, listed beside its chats.
interface SiteConversationsList {
	items: SiteConversationSummary[];
	error?: string;
	onRetry: () => void;
}

type SiteChatItem =
	| { kind: 'chat'; id: string; session: AiSessionSummary }
	| { kind: 'site'; id: string; conversation: SiteConversationSummary };

// Places each site conversation by its last activity, keeping the chats in their own order.
function mergeByActivity(
	chats: AiSessionSummary[],
	conversations: SiteConversationSummary[]
): SiteChatItem[] {
	const sorted = [ ...conversations ].sort(
		( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt )
	);
	const merged: SiteChatItem[] = [];
	let next = 0;
	for ( const session of chats ) {
		while (
			next < sorted.length &&
			Date.parse( sorted[ next ].updatedAt ) > Date.parse( session.updatedAt )
		) {
			merged.push( {
				kind: 'site',
				id: `site:${ sorted[ next ].id }`,
				conversation: sorted[ next ],
			} );
			next++;
		}
		merged.push( { kind: 'chat', id: session.id, session } );
	}
	for ( const conversation of sorted.slice( next ) ) {
		merged.push( { kind: 'site', id: `site:${ conversation.id }`, conversation } );
	}
	return merged;
}

// The chats listed under a site's row.
export function SiteChats( {
	site,
	chats,
	open,
	expanded,
	loadError,
	reorderable,
	activeSessionId,
	pendingChat,
	onOpenDraft,
	onReorderChats,
	onSiteOpen,
	siteConversations,
}: {
	site: SiteDetails;
	chats: AiSessionSummary[];
	open: boolean;
	// Folding the site resets Show more.
	expanded: boolean;
	loadError: boolean;
	reorderable: boolean;
	activeSessionId?: string;
	pendingChat?: { label: string; active: boolean };
	onOpenDraft: () => void;
	onReorderChats: ( ids: string[] ) => void | Promise< unknown >;
	onSiteOpen?: () => void;
	siteConversations?: SiteConversationsList;
} ) {
	const [ chatCount, setChatCount ] = useState( CHATS_INITIAL_COUNT );
	const merged = siteConversations?.items.length
		? mergeByActivity( chats, siteConversations.items )
		: undefined;
	const listLength = merged?.length ?? chats.length;
	const visibleCount = Math.max(
		chatCount,
		( merged ?? chats ).findIndex( ( item ) => item.id === activeSessionId ) + 1
	);
	const visibleChats = chats.slice( 0, visibleCount );
	const panelRef = useRef< HTMLDivElement >( null );
	const previousHeight = useRef< number | undefined >( undefined );
	const expansion = useRef< Animation | undefined >( undefined );
	useLayoutEffect( () => {
		const panel = panelRef.current;
		const from = previousHeight.current;
		previousHeight.current = undefined;
		expansion.current?.cancel();
		if ( ! panel || from === undefined || ! open || ! panel.animate ) return;
		const style = getComputedStyle( panel );
		const value = style.transitionDuration;
		const duration = parseFloat( value ) * ( value.endsWith( 'ms' ) ? 1 : 1000 );
		if ( ! duration ) return;
		expansion.current = panel.animate(
			[ { height: `${ from }px` }, { height: `${ panel.scrollHeight }px` } ],
			{ duration, easing: style.transitionTimingFunction }
		);
		return () => expansion.current?.cancel();
	}, [ chatCount, open ] );
	useEffect( () => {
		if ( ! expanded ) {
			setChatCount( CHATS_INITIAL_COUNT );
		}
	}, [ expanded ] );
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
		listLength > visibleCount ? (
			<SidebarMenuItem>
				<SidebarMenuButton
					muted
					inset
					onClick={ () => {
						previousHeight.current = panelRef.current?.getBoundingClientRect().height;
						setChatCount( visibleCount + CHATS_PAGE_SIZE );
					} }
				>
					<SidebarMenuLabel>{ __( 'Show more' ) }</SidebarMenuLabel>
				</SidebarMenuButton>
			</SidebarMenuItem>
		) : null;

	return (
		<CollapsiblePanel ref={ panelRef } open={ open } className={ styles.chatsPanel }>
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
							.slice( 0, visibleCount )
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
		</CollapsiblePanel>
	);
}
