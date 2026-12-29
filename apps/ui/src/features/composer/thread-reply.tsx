import { getMessagePreview } from '@studio/agent/protocol/reply-reference';
import { IconButton } from '@studio/ds';
import { XIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';
import type { ThreadTarget } from './draft-store';
import type { KeyboardEventHandler } from 'react';

// Says which message the draft answers in a thread.
export function ThreadReply( {
	thread,
	onCancel,
	onKeyDown,
}: {
	thread: ThreadTarget;
	onCancel: () => void;
	onKeyDown: KeyboardEventHandler;
} ) {
	return (
		<div className={ styles.threadReply } onKeyDown={ onKeyDown }>
			<span className={ styles.threadReplyText } aria-live="polite">
				<span className={ styles.threadReplyTitle }>
					{ sprintf(
						/* translators: %s: author of the channel message. */
						__( 'Replying to %s in a thread' ),
						thread.name
					) }
				</span>
				<span className={ styles.threadReplyPreview } dir="auto">
					{ getMessagePreview( thread.text ) }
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
