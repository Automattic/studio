import {
	Badge,
	NotificationDot,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
} from '@studio/ds';
import { ChevronDownIcon, ChevronRightIcon, HashIcon } from '@studio/ds/icons';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import {
	isSiteConversationUnread,
	useChannelUnread,
	useOpenChannel,
	useSiteConversationIntent,
} from '@/data/queries/use-site-conversations';
import { useRevealSiteChat } from '@/data/use-open-site';
import { ChannelActions, ThreadActions } from '@/features/chats';
import { SiteConversationRow } from './site-conversation-row';
import styles from './style.module.css';
import type { SiteConversationSummary, SiteDetails } from '@/data/core';
import type { SiteChannel, SiteMention } from '@studio/providers';

export const isActiveSince = ( thread: { updatedAt?: string }, since: number ) =>
	Date.parse( thread.updatedAt ?? '' ) >= since;

export function NativeChannelRow( {
	site,
	channel,
	activeId,
	viewedId,
	activeThread,
	mentions = [],
	since,
	expanded,
	onToggle,
	onExpand,
	onOpen,
}: {
	site: SiteDetails;
	channel: SiteChannel;
	activeId?: string;
	viewedId?: string;
	activeThread?: SiteConversationSummary;
	mentions?: SiteMention[];
	since: number;
	expanded: boolean;
	onToggle: () => void;
	onExpand: () => void;
	onOpen?: () => void;
} ) {
	const openChannel = useOpenChannel();
	const navigate = useNavigate();
	const router = useRouter();
	const revealChat = useRevealSiteChat();
	const openChat = () => {
		revealChat( site.id );
		onOpen?.();
	};
	const name = channel.name || __( 'Untitled channel' );
	const active = !! activeId && channel.mainConversationId === activeId;
	const preload = useSiteConversationIntent( site.id, channel.mainConversationId, active );
	const mentionedIds = mentions
		.filter(
			( { conversationId, channel: mentionedIn } ) =>
				conversationId === channel.mainConversationId ||
				mentionedIn?.id === channel.id ||
				channel.threads.some( ( thread ) => thread.id === conversationId )
		)
		.map( ( mention ) => mention.conversationId );
	const unread = useChannelUnread(
		site.id,
		channel,
		!! viewedId && channel.mainConversationId === viewedId
	);
	return (
		<ChannelRow
			name={ name }
			active={ active }
			activeId={ activeId }
			viewedId={ viewedId ?? '' }
			threads={ channel.threads }
			activeThread={ active ? undefined : activeThread }
			expanded={ expanded }
			onToggle={ onToggle }
			preload={ preload }
			mentionedIds={ mentionedIds }
			since={ since }
			unread={ unread }
			isThreadUnread={ ( thread ) => isSiteConversationUnread( site.id, thread, true ) }
			onSelect={ async () => {
				const { href } = router.state.location;
				const conversationId = await openChannel( site, channel );
				// They went elsewhere meanwhile.
				if ( router.state.location.href !== href ) return;
				onExpand();
				openChat();
				await navigate( {
					to: '/sites/$siteId/conversations/$conversationId',
					params: { siteId: site.id, conversationId },
				} );
			} }
			actions={ <ChannelActions site={ site } channel={ channel } sidebar /> }
			renderThread={ ( thread ) => (
				<SiteConversationRow
					key={ thread.id }
					siteId={ site.id }
					conversation={ thread }
					active={ activeId === thread.id }
					viewed={ viewedId === thread.id }
					mentioned={ mentionedIds.includes( thread.id ) }
					onOpen={ openChat }
					actions={
						channel.threads.some( ( row ) => row.id === thread.id ) ? (
							<ThreadActions
								site={ site }
								channelId={ channel.id }
								thread={ thread }
								joined
								sidebar
							/>
						) : undefined
					}
					thread
				/>
			) }
		/>
	);
}

export function ChannelRow< Thread extends { id: string; updatedAt?: string } >( {
	name,
	active,
	activeId,
	viewedId = activeId,
	activeThread,
	threads,
	expanded,
	onToggle,
	preload,
	mentionedIds = [],
	since,
	includeOlder = false,
	renderLabel,
	unread,
	isThreadUnread,
	onSelect,
	actions,
	renderThread,
}: {
	name: string;
	active: boolean;
	activeId?: string;
	// The active one, unless the preview covers it.
	viewedId?: string;
	activeThread?: Thread;
	threads: Thread[];
	expanded: boolean;
	onToggle: () => void;
	preload?: ComponentProps< typeof SidebarMenuButton >;
	mentionedIds?: string[];
	since: number;
	includeOlder?: boolean;
	renderLabel?: ( visibleThreads: Thread[] ) => ReactNode;
	unread?: boolean;
	isThreadUnread?: ( thread: Thread ) => boolean;
	onSelect: () => Promise< void >;
	actions?: ReactNode;
	renderThread: ( thread: Thread ) => ReactNode;
} ) {
	const [ opening, setOpening ] = useState( false );
	const [ count, setCount ] = useState( 5 );
	const recent = includeOlder
		? threads
		: threads.filter( ( thread ) => isActiveSince( thread, since ) );
	const listed = new Set( recent.slice( 0, count ).map( ( thread ) => thread.id ) );
	const visible = threads.filter(
		( { id } ) => listed.has( id ) || id === activeId || mentionedIds.includes( id )
	);
	if ( activeThread && ! visible.some( ( thread ) => thread.id === activeThread.id ) ) {
		visible.push( activeThread );
	}
	// A thread's own row shows its mention once the channel is expanded.
	const mentioned = mentionedIds.some(
		( id ) => id !== viewedId && ! ( expanded && visible.some( ( thread ) => thread.id === id ) )
	);
	const showUnread =
		unread ||
		( ! expanded &&
			recent.some( ( thread ) => thread.id !== viewedId && isThreadUnread?.( thread ) ) );
	return (
		<SidebarMenuItem className={ styles.site }>
			<SidebarMenuRow className={ styles.channelRow }>
				<SidebarMenuButton
					{ ...preload }
					active={ active }
					aria-current={ active ? 'page' : undefined }
					aria-busy={ opening || undefined }
					onClick={ async () => {
						if ( opening ) return;
						setOpening( true );
						try {
							await onSelect();
						} catch ( error ) {
							toast.error( __( 'Couldn’t open the channel' ), {
								description: errorMessage( error ),
							} );
						} finally {
							setOpening( false );
						}
					} }
				>
					<HashIcon />
					{ renderLabel ? (
						renderLabel( expanded ? visible : [] )
					) : (
						<SidebarMenuLabel>{ name }</SidebarMenuLabel>
					) }
					{ mentioned ? (
						<Badge
							variant="accent"
							size="count"
							role="img"
							aria-label={ __( 'You were mentioned' ) }
						>
							@
						</Badge>
					) : (
						showUnread && <NotificationDot position="inline" label={ __( 'Unread' ) } />
					) }
				</SidebarMenuButton>
				<SidebarMenuActions showOnHover>
					{ !! visible.length && (
						<SidebarIconButton
							icon={ expanded ? <ChevronDownIcon /> : <ChevronRightIcon /> }
							label={ sprintf( __( 'Threads for %s' ), name ) }
							aria-expanded={ expanded }
							onClick={ onToggle }
						/>
					) }
					{ actions }
				</SidebarMenuActions>
			</SidebarMenuRow>
			{ expanded && !! visible.length && (
				<div
					className={ styles.channelThreads }
					role="group"
					aria-label={ sprintf( __( '%s threads' ), name ) }
				>
					<SidebarMenu>
						{ visible.map( renderThread ) }
						{ recent.some( ( thread ) => ! visible.includes( thread ) ) && (
							<SidebarMenuItem>
								<SidebarMenuButton muted inset onClick={ () => setCount( count + 10 ) }>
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
