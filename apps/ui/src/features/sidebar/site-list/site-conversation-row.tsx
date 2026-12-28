import { NotificationDot, SidebarMenuButton, SidebarMenuItem, SidebarMenuLabel } from '@studio/ds';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { isSiteConversationUnread } from '@/data/queries/use-site-conversations';
import type { SiteConversationSummary } from '@/data/core';

export function SiteConversationRow( {
	siteId,
	conversation,
	active,
	onOpen,
	thread,
}: {
	siteId: string;
	conversation: SiteConversationSummary;
	active: boolean;
	onOpen?: () => void;
	thread?: boolean;
} ) {
	const navigate = useNavigate();
	return (
		<SidebarMenuItem>
			<SidebarMenuButton
				inset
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
				<SidebarMenuLabel>
					{ conversation.title ||
						( thread ? __( 'Untitled thread' ) : __( 'Untitled conversation' ) ) }
				</SidebarMenuLabel>
				{ ! active && isSiteConversationUnread( siteId, conversation, thread ) ? (
					<NotificationDot position="end" label={ __( 'Unread' ) } />
				) : null }
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}
