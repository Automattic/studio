import {
	Badge,
	NotificationDot,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuActions,
	SidebarMenuRow,
} from '@studio/ds';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { MessageSquare } from 'lucide-react';
import type { ReactNode } from 'react';
import {
	isSiteConversationUnread,
	useSiteConversationIntent,
} from '@/data/queries/use-site-conversations';
import { BotStatusIcon } from '@/features/chats';
import type { SiteConversationSummary } from '@/data/core';

export function SiteConversationRow( {
	siteId,
	conversation,
	active,
	viewed = active,
	mentioned,
	onOpen,
	thread,
	standalone,
	actions,
}: {
	siteId: string;
	conversation: SiteConversationSummary;
	active: boolean;
	// False when it's open but the preview covers it.
	viewed?: boolean;
	mentioned?: boolean;
	onOpen?: () => void;
	thread?: boolean;
	standalone?: boolean;
	actions?: ReactNode;
} ) {
	const navigate = useNavigate();
	const preload = useSiteConversationIntent( siteId, conversation.id, active );
	const button = (
		<SidebarMenuButton
			{ ...preload }
			inset={ ! standalone }
			active={ active }
			aria-current={ active ? 'page' : undefined }
			aria-description={ thread ? __( 'Thread on the site' ) : __( 'Conversation on the site' ) }
			onClick={ () => {
				onOpen?.();
				void navigate( {
					to: '/sites/$siteId/conversations/$conversationId',
					params: { siteId, conversationId: conversation.id },
				} );
			} }
		>
			{ standalone && <MessageSquare aria-hidden="true" /> }
			<SidebarMenuLabel>
				{ conversation.title ||
					( thread ? __( 'Untitled thread' ) : __( 'Untitled conversation' ) ) }
			</SidebarMenuLabel>
			<BotStatusIcon status={ conversation } />
			{ ! viewed && mentioned ? (
				<Badge variant="accent" size="count" role="img" aria-label={ __( 'You were mentioned' ) }>
					@
				</Badge>
			) : ! viewed && isSiteConversationUnread( siteId, conversation, thread ) ? (
				<NotificationDot position="end" label={ __( 'Unread' ) } />
			) : null }
		</SidebarMenuButton>
	);
	return (
		<SidebarMenuItem>
			{ actions ? (
				<SidebarMenuRow>
					{ button }
					<SidebarMenuActions showOnHover>{ actions }</SidebarMenuActions>
				</SidebarMenuRow>
			) : (
				button
			) }
		</SidebarMenuItem>
	);
}
