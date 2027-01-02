import { __, _n, sprintf } from '@wordpress/i18n';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { RelativeTime } from '@/features/site-card';
import { MemberName } from '../member-name';
import styles from './style.module.css';
import type { SiteThreadSummary } from '@studio/providers';

type FindAuthor = (
	type: 'person' | 'bot',
	id?: string
) => { name: string; avatar?: string } | undefined;

export function replyCountLabel( count: number ) {
	return count === 0
		? __( 'No replies yet' )
		: sprintf(
				/* translators: %d: number of replies in the thread. */
				_n( '%d reply', '%d replies', count ),
				count
		  );
}

export function ThreadDetails( {
	thread,
	fromMessage,
	replyCount,
	joined,
	findAuthor,
	descriptionId,
	workingLabel,
}: {
	thread: Pick<
		SiteThreadSummary,
		'title' | 'updatedAt' | 'messageCount' | 'originMessageId' | 'lastMessage' | 'participants'
	>;
	fromMessage?: boolean;
	replyCount?: number;
	joined?: boolean;
	findAuthor: FindAuthor;
	descriptionId?: string;
	workingLabel?: string;
} ) {
	const title = thread.title || __( 'Untitled thread' );
	const count = replyCountLabel(
		replyCount ??
			Math.max(
				0,
				( thread.messageCount ?? 0 ) - ( fromMessage || thread.originMessageId ? 1 : 0 )
			)
	);
	const last = thread.lastMessage;
	const type = last?.role === 'assistant' ? 'bot' : 'person';
	const name =
		last?.author ||
		findAuthor( type, type === 'bot' ? last?.agent : last?.authorId )?.name ||
		( type === 'bot' ? last?.agent || __( 'Bot' ) : __( 'Unknown person' ) );
	const time = last?.createdAt || thread.updatedAt;
	return (
		<span className={ styles.threadSummary }>
			<span className={ styles.threadHeadline }>
				{ !! thread.participants?.length && (
					<span className={ styles.threadFaces }>
						{ thread.participants.slice( 0, 3 ).map( ( participant ) => {
							const member = findAuthor( participant.type, participant.id );
							return (
								<MemberName
									key={ `${ participant.type }:${ participant.id }` }
									avatarOnly
									member={ {
										type: participant.type,
										name:
											participant.name ||
											member?.name ||
											( participant.type === 'bot' ? participant.id : __( 'Unknown person' ) ),
										avatar: member?.avatar,
									} }
								/>
							);
						} ) }
					</span>
				) }
				<span className={ styles.threadTitle } title={ title } dir="auto">
					{ title }
				</span>
				{ ( replyCount !== undefined || thread.messageCount !== undefined ) && (
					<span
						className={ styles.threadDetails }
						dir="auto"
						id={ descriptionId && `${ descriptionId }-count` }
					>
						{ count }
					</span>
				) }
				{ joined && (
					<span
						className={ styles.threadDetails }
						id={ descriptionId && `${ descriptionId }-joined` }
					>
						{ __( 'Joined' ) }
					</span>
				) }
			</span>
			{ ( workingLabel || last || time ) && (
				<span
					className={ styles.threadActivity }
					id={ descriptionId && `${ descriptionId }-activity` }
				>
					{ workingLabel ? (
						<span className={ styles.threadPreview } data-working title={ workingLabel } dir="auto">
							{ workingLabel }
						</span>
					) : last ? (
						<span className={ styles.threadPreview } dir="auto">
							{ sprintf(
								/* translators: %s: name of the person or bot whose message follows. */
								__( '%s:' ),
								name
							) }{ ' ' }
							<ReactMarkdown
								remarkPlugins={ [ remarkGfm ] }
								allowedElements={ [] }
								unwrapDisallowed
							>
								{ last.preview }
							</ReactMarkdown>
						</span>
					) : null }
					{ time && (
						<bdi>
							<RelativeTime timestamp={ time } active compact style="short" />
						</bdi>
					) }
				</span>
			) }
		</span>
	);
}
