import { Badge, NotificationDot } from '@studio/ds';
import { __ } from '@wordpress/i18n';

export interface Attention {
	mentioned: boolean;
	unread: boolean;
}

// What rows that don't show have for the person: a mention, or else unread messages.
export function AttentionMark( { mentioned, unread }: Attention ) {
	if ( mentioned ) {
		return (
			<Badge variant="accent" size="count" role="img" aria-label={ __( 'You were mentioned' ) }>
				@
			</Badge>
		);
	}
	return unread ? <NotificationDot position="inline" label={ __( 'Unread' ) } /> : null;
}
