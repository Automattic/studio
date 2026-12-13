import { Badge, SidebarMenuButton, SidebarMenuItem, SidebarMenuLabel } from '@studio/ds';
import { useNavigate, useParams } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import type { SiteConversationSummary } from '@/data/core';

function getSiteConversationTitle( conversation: { title?: string } ): string {
	return conversation.title || __( 'Untitled conversation' );
}

// A conversation the site's agent recorded on the site, such as a Discord thread, which opens
// read-only.
export function SiteConversationRow( {
	siteId,
	conversation,
	onOpen,
}: {
	siteId: string;
	conversation: SiteConversationSummary;
	onOpen?: () => void;
} ) {
	const navigate = useNavigate();
	const active = useParams( {
		strict: false,
		select: ( params ) => params.siteId === siteId && params.conversationId === conversation.id,
	} );
	const title = getSiteConversationTitle( conversation );
	return (
		<SidebarMenuItem>
			<SidebarMenuButton
				inset
				active={ active }
				aria-current={ active ? 'page' : undefined }
				aria-description={
					conversation.source
						? sprintf(
								/* translators: %s: where the conversation took place, such as Discord. */
								__( 'Conversation on %s, stored on the site' ),
								conversation.source
						  )
						: __( 'Conversation stored on the site' )
				}
				onClick={ () => {
					onOpen?.();
					void navigate( {
						to: '/sites/$siteId/conversations/$conversationId',
						params: { siteId, conversationId: conversation.id },
					} );
				} }
			>
				<SidebarMenuLabel>{ title }</SidebarMenuLabel>
				{ conversation.source ? (
					<Badge variant="muted" size="xs">
						{ conversation.source }
					</Badge>
				) : null }
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}

export function RetryLoadingSiteConversations( {
	message,
	onRetry,
}: {
	message: string;
	onRetry: () => void;
} ) {
	return (
		<SidebarMenuItem>
			<SidebarMenuButton muted inset tooltip={ message } onClick={ onRetry }>
				<SidebarMenuLabel>{ __( 'Retry loading site conversations' ) }</SidebarMenuLabel>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}
