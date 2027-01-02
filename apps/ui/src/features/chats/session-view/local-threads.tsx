import { Link } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { getSessionTitle } from '@/lib/chat-mention';
import { ThreadOrigin } from '../threads/thread-origin';
import { ThreadDetails } from '../threads/thread-details';
import styles from '../threads/style.module.css';
import type {
	AiSessionSummary,
	ThreadAuthor,
	ThreadOrigin as Origin,
} from '@studio/agent/protocol/sessions/types';
import type { ComponentProps } from 'react';

export const threadAuthorName = ( author: ThreadAuthor ) =>
	author.name ?? ( author.type === 'person' ? __( 'You' ) : author.id );

export function LocalThreadRow( {
	thread,
	findAuthor,
}: {
	thread: AiSessionSummary;
	findAuthor: ComponentProps< typeof ThreadDetails >[ 'findAuthor' ];
} ) {
	const activity = thread.threadActivity;
	if ( ! activity?.replyCount ) return null;
	const last = activity.lastReply;
	return (
		<Link
			className={ styles.threadLink }
			data-local-thread
			data-leading={ thread.threadOrigin?.author.type === 'bot' || undefined }
			to="/sessions/$sessionId"
			params={ { sessionId: thread.id } }
		>
			<ThreadDetails
				replyCount={ activity.replyCount }
				findAuthor={ findAuthor }
				thread={ {
					title: getSessionTitle( thread ),
					updatedAt: thread.updatedAt,
					participants: activity.participants.map( ( author ) => ( {
						...author,
						name: threadAuthorName( author ),
					} ) ),
					lastMessage: last && {
						role: last.author.type === 'person' ? 'user' : 'assistant',
						author: threadAuthorName( last.author ),
						preview: last.preview,
						createdAt: last.createdAt,
					},
				} }
			/>
		</Link>
	);
}

export function LocalThreadOrigin( { origin }: { origin: Origin } ) {
	return (
		<ThreadOrigin
			own={ origin.author.type === 'person' }
			author={ {
				type: origin.author.type,
				id: origin.author.id,
				name: threadAuthorName( origin.author ),
			} }
			text={ origin.text }
		/>
	);
}
