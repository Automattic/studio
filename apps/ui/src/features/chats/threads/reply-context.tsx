import { getMessagePreview } from '@studio/agent/protocol/reply-reference';
import { IconButton } from '@studio/ds';
import { XIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';
import type { KeyboardEvent } from 'react';

export function cancelThreadReplyOnEscape( event: KeyboardEvent, cancel: () => void ) {
	if ( event.key === 'Escape' && ! event.defaultPrevented && ! event.nativeEvent.isComposing ) {
		event.stopPropagation();
		cancel();
	}
}

export function ReplyContext( {
	name,
	text,
	onCancel,
}: {
	name: string;
	text: string;
	onCancel: () => void;
} ) {
	return (
		<div className={ styles.replyContext }>
			<span className={ styles.replyContextText } aria-live="polite">
				<span className={ styles.threadTitle }>
					{ sprintf(
						/* translators: %s: author of the channel message. */ __(
							'Replying to %s in a thread'
						),
						name
					) }
				</span>
				<span className={ styles.threadPreview } dir="auto">
					{ getMessagePreview( text ) }
				</span>
			</span>
			<IconButton
				size="sm"
				variant="muted-ghost"
				icon={ <XIcon /> }
				label={ __( 'Cancel reply' ) }
				onClick={ onCancel }
			/>
		</div>
	);
}
