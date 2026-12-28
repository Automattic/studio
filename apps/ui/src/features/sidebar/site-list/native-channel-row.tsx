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
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useState } from 'react';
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

const WEEK = 7 * 24 * 60 * 60 * 1000;

export function NativeChannelRow( {
	site,
	channel,
	activeId,
	activeThread,
	mentions = [],
	expanded,
	onToggle,
	onExpand,
	onOpen,
}: {
	site: SiteDetails;
	channel: SiteChannel;
	activeId?: string;
	activeThread?: SiteConversationSummary;
	mentions?: SiteMention[];
	expanded: boolean;
	onToggle: () => void;
	onExpand: () => void;
	onOpen?: () => void;
} ) {
	const openChannel = useOpenChannel();
	const navigate = useNavigate();
	const revealChat = useRevealSiteChat();
	const openChat = () => {
		revealChat( site.id );
		onOpen?.();
	};
	const name = channel.name || __( 'Untitled channel' );
	const [ opening, setOpening ] = useState( false );
	const [ count, setCount ] = useState( 5 );
	const [ since, setSince ] = useState( () => Date.now() - WEEK );
	useEffect( () => {
		if ( ! expanded ) return;
		const update = () => setSince( Date.now() - WEEK );
		update();
		const timer = setInterval( update, 60_000 );
		return () => clearInterval( timer );
	}, [ expanded ] );
	const recent = channel.threads.filter(
		( thread ) => Date.parse( thread.updatedAt ?? '' ) >= since
	);
	const listed = new Set( recent.slice( 0, count ).map( ( thread ) => thread.id ) );
	const visible = channel.threads.filter(
		( thread ) => listed.has( thread.id ) || thread.id === activeId
	);
	const active = !! activeId && channel.mainConversationId === activeId;
	const preload = useSiteConversationIntent( site.id, channel.mainConversationId, active );
	const mentioned = mentions.some(
		( mention ) =>
			mention.conversationId !== activeId &&
			( mention.conversationId === channel.mainConversationId ||
				( ! expanded &&
					( mention.channel?.id === channel.id ||
						channel.threads.some( ( thread ) => thread.id === mention.conversationId ) ) ) )
	);
	const unread =
		useChannelUnread( site.id, channel, active ) ||
		( ! expanded &&
			recent.some(
				( thread ) => thread.id !== activeId && isSiteConversationUnread( site.id, thread, true )
			) );
	if ( ! active && activeThread && ! visible.some( ( thread ) => thread.id === activeThread.id ) ) {
		visible.push( activeThread );
	}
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
							const conversationId = await openChannel( site, channel );
							onExpand();
							openChat();
							await navigate( {
								to: '/sites/$siteId/conversations/$conversationId',
								params: { siteId: site.id, conversationId },
							} );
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
					<SidebarMenuLabel>{ name }</SidebarMenuLabel>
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
						unread && <NotificationDot position="inline" label={ __( 'Unread' ) } />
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
					<ChannelActions site={ site } channel={ channel } sidebar />
				</SidebarMenuActions>
			</SidebarMenuRow>
			{ expanded && !! visible.length && (
				<div
					className={ styles.channelThreads }
					role="group"
					aria-label={ sprintf( __( '%s threads' ), name ) }
				>
					<SidebarMenu>
						{ visible.map( ( thread ) => (
							<SiteConversationRow
								key={ thread.id }
								siteId={ site.id }
								conversation={ thread }
								active={ activeId === thread.id }
								mentioned={ mentions.some( ( mention ) => mention.conversationId === thread.id ) }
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
						) ) }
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
