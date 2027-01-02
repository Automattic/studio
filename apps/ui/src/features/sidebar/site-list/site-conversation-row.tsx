import {
	Badge,
	NotificationDot,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuActions,
	SidebarMenuRow,
	VisuallyHidden,
} from '@studio/ds';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { MessageSquare } from 'lucide-react';
import type { ReactNode } from 'react';
import {
	isSiteConversationUnread,
	useSiteConversationIntent,
} from '@/data/queries/use-site-conversations';
import { NeedsInputBadge } from './needs-input-badge';
import styles from './style.module.css';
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
	const needsInput = !! conversation.needsYouAgents?.length;
	const working = ! needsInput && !! conversation.activeAgents?.length;
	const button = (
		<SidebarMenuButton
			{ ...preload }
			inset={ ! standalone }
			active={ active }
			className={ needsInput ? styles.chatNeedsInput : undefined }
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
			{ working && <VisuallyHidden>{ __( 'Working…' ) }</VisuallyHidden> }
			<SidebarMenuLabel className={ working ? 'studio-shimmer' : undefined }>
				{ conversation.title ||
					( thread ? __( 'Untitled thread' ) : __( 'Untitled conversation' ) ) }
			</SidebarMenuLabel>
			{ ! viewed && mentioned ? (
				<Badge variant="accent" size="count" role="img" aria-label={ __( 'You were mentioned' ) }>
					@
				</Badge>
			) : ! viewed && isSiteConversationUnread( siteId, conversation, thread ) ? (
				<NotificationDot position={ needsInput ? 'inline' : 'end' } label={ __( 'Unread' ) } />
			) : null }
			{ needsInput && <NeedsInputBadge label={ __( 'A bot needs you' ) } /> }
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
