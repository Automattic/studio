import { attachmentRows } from '../image-gallery/rows';
import { galleryId, imageEntry } from '@/data/image-reply';
import toolStyles from '@/features/chats/tool-link/style.module.css';
import { chatMentionPattern } from '@/lib/chat-mention';
import { getMessagePreview, type ReplyReference } from '@studio/agent/protocol/reply-reference';
import { AttachmentChip, AttachmentChipTrigger } from '@studio/ds';
import { MessageSquareTextIcon, AttachmentIcon, CodeIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { memo, type ReactNode } from 'react';
import { MessageActions, type MessageMenuProps } from './message-menu';
import { Markdown } from '@/features/chats/markdown';
import { ImageGallery } from '../image-gallery';
import {
	joinedAttributes,
	isThumbnail,
	hasElementReference,
	type Joined,
} from '@/features/chats/session-view/conversation/joined';
import { SCROLL_ANCHOR_ATTRIBUTE } from '@/features/chats/session-view/use-anchored-scroll';
import {
	MESSAGE_TEXT_ATTRIBUTE,
	QUOTABLE_TEXT_ATTRIBUTE,
} from '@/features/chats/use-text-context-menu';
import styles from './style.module.css';
import type { StudioChatAttachmentSummary } from '@studio/agent/protocol/sessions/entry-types';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';

function renderUserText( text: string, onOpenChat?: ( sessionId: string ) => void ) {
	const parts: ReactNode[] = [];
	let start = 0;
	for ( const match of text.matchAll( chatMentionPattern ) ) {
		const [ , title, sessionId ] = match;
		parts.push(
			text.slice( start, match.index ),
			<a
				key={ match.index }
				className={ toolStyles.toolLink }
				href={ `/sessions/${ encodeURIComponent( sessionId ) }` }
				onClick={ ( event ) => {
					if ( ! onOpenChat || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey )
						return;
					event.preventDefault();
					onOpenChat( sessionId );
				} }
			>
				<MessageSquareTextIcon aria-hidden="true" />
				{ title }
			</a>
		);
		start = match.index + match[ 0 ].length;
	}
	if ( ! start ) return text;
	parts.push( text.slice( start ) );
	return parts;
}

function ReferenceChip( {
	label,
	preview,
	reply,
	onOpenReply,
	...joined
}: {
	label: string;
	preview?: string;
	reply?: ReplyReference;
	onOpenReply?: ( reply: ReplyReference ) => void;
} & Joined ) {
	const imageReply = Boolean( reply && imageEntry( reply.entryId ) );
	const content = (
		<>
			{ ! reply && <CodeIcon aria-hidden="true" /> }
			{ preview ? (
				<span className={ styles.replyPreview }>
					<img src={ preview } alt="" loading="lazy" />
				</span>
			) : (
				<span className={ styles.referenceText }>{ label }</span>
			) }
		</>
	);
	return (
		<AttachmentChip
			variant="outline"
			className={ styles.referenceChip }
			data-image-reply={ imageReply || undefined }
			data-side="user"
			font={ reply ? 'default' : 'mono' }
			title={ reply ? undefined : label }
			{ ...joinedAttributes( joined ) }
		>
			{ reply ? (
				<AttachmentChipTrigger
					nativeButton={ false }
					role="link"
					aria-label={ preview ? label : undefined }
					render={
						<a
							href={ `/sessions/${ encodeURIComponent(
								reply.sessionId
							) }?message=${ encodeURIComponent( reply.entryId ) }` }
						/>
					}
					onClick={ ( event ) => {
						if (
							onOpenReply &&
							! ( event.metaKey || event.ctrlKey || event.shiftKey || event.altKey )
						) {
							event.preventDefault();
							onOpenReply( reply );
						}
					} }
					title={ label }
				>
					{ content }
				</AttachmentChipTrigger>
			) : (
				content
			) }
		</AttachmentChip>
	);
}

function MessageAuthor( { name, avatar }: { name: string; avatar?: string } ) {
	return (
		<div className={ styles.authorName }>
			<span className={ styles.authorAvatar } aria-hidden="true">
				{ avatar ? <img src={ avatar } alt="" /> : name.charAt( 0 ).toUpperCase() }
			</span>
			<span>{ name }</span>
		</div>
	);
}

export const UserTurn = memo( function UserTurn( {
	entryId,
	authorId,
	authorName,
	authorAvatar,
	showActions,
	compactActions,
	reply,
	onReply,
	onOpenReply,
	onOpenChat,
	text,
	attachments,
	replyPreview,
	annotation,
	checkpointError,
	...joined
}: {
	entryId?: string;
	authorId?: string;
	authorName?: string;
	authorAvatar?: string;
	showActions: boolean;
	compactActions?: boolean;
	reply?: ReplyReference;
	onReply?: ( entryId: string, text: string, imageId?: string ) => void;

	onOpenReply?: ( reply: ReplyReference ) => void;
	onOpenChat?: ( sessionId: string ) => void;
	text: string;
	attachments?: StudioChatAttachmentSummary[];
	replyPreview?: string;
	annotation?: StudioVisualAnnotationSummary;
	checkpointError?: string;
} & Joined ) {
	const imageReply = reply && imageEntry( reply.entryId );
	const singleImage =
		entryId && attachments?.length === 1 && isThumbnail( attachments[ 0 ] )
			? galleryId( entryId, 0 ) + '-0'
			: undefined;
	const referenceLabel = imageReply
		? __( 'Sent an image' )
		: reply
		? getMessagePreview( reply.excerpt )
		: annotation && hasElementReference( annotation )
		? [ annotation.elementLabel ?? `<${ annotation.tag }>`, annotation.nearbyText ]
				.filter( Boolean )
				.join( ' · ' )
		: undefined;
	const attachmentList = attachments?.length ? (
		<ul className={ styles.userAttachments }>
			{ attachmentRows( attachments ).map( ( row ) => {
				const { index } = row;
				if ( 'images' in row ) {
					const { images } = row;
					const sourceId = entryId ? galleryId( entryId, index ) : undefined;
					return (
						<li className={ styles.userImageAttachment } key={ index }>
							<ImageGallery compact sourceId={ sourceId } images={ images } />
						</li>
					);
				}
				const attachment = row.item;
				return (
					<AttachmentChip
						key={ `${ attachment.name }:${ index }` }
						render={ <li /> }
						className={ styles.userAttachment }
						title={ attachment.name }
					>
						<AttachmentIcon kind={ attachment.kind } mimeType={ attachment.mimeType } />
						<span className={ styles.userAttachmentName }>{ attachment.name }</span>
					</AttachmentChip>
				);
			} ) }
		</ul>
	) : null;
	const galleryOnly =
		! text && attachments && attachments.length > 1 && attachments.every( isThumbnail );
	const thumbnailAboveText = isThumbnail( attachments?.at( -1 ) );
	const referenceJoinedAbove = text && attachmentList ? ! thumbnailAboveText : joined.joinedAbove;
	const referenceJoinedBelow =
		text || ! attachmentList
			? Boolean( text ) || joined.joinedBelow
			: ! isThumbnail( attachments?.[ 0 ] );
	return (
		<div
			className={ styles.userTurn }
			data-gallery-only={ galleryOnly || undefined }
			data-author-id={ authorId }
			data-message-id={ entryId }
			{ ...joinedAttributes( joined ) }
			{ ...{ [ MESSAGE_TEXT_ATTRIBUTE ]: text, [ SCROLL_ANCHOR_ATTRIBUTE ]: '' } }
		>
			{ authorName && ! joined.joinedAbove && (
				<MessageAuthor name={ authorName } avatar={ authorAvatar } />
			) }
			{ text && attachmentList }
			{ referenceLabel && (
				<ReferenceChip
					label={ referenceLabel }
					preview={ replyPreview }
					reply={ reply }
					onOpenReply={ onOpenReply }
					joinedAbove={ referenceJoinedAbove }
					joinedBelow={ referenceJoinedBelow }
				/>
			) }
			<div className={ styles.userMessageRow }>
				{ text ? (
					<div
						className={ styles.userText }
						data-side="user"
						{ ...joinedAttributes( {
							...joined,
							joinedAbove:
								Boolean( referenceLabel && ! imageReply ) ||
								( joined.joinedAbove && ! thumbnailAboveText ),
						} ) }
					>
						<div className={ styles.userTextBody }>{ renderUserText( text, onOpenChat ) }</div>
					</div>
				) : (
					attachmentList
				) }
				{ showActions && (
					<MessageActions
						text={ text }
						compact={ compactActions }
						onReply={
							! galleryOnly && entryId && onReply
								? () =>
										onReply(
											entryId,
											text ||
												attachments?.map( ( a ) => a.name ).join( ', ' ) ||
												annotation?.elementLabel ||
												__( 'Attachment' ),
											singleImage
										)
								: undefined
						}
					/>
				) }
			</div>
			{ checkpointError ? (
				<p className={ styles.checkpointNote }>
					{ __( 'No checkpoint was saved for this message.' ) }
				</p>
			) : null }
		</div>
	);
} );

export const AssistantText = memo( function AssistantText( {
	authorId,
	authorName,
	authorAvatar,
	showActions = true,
	compactActions,
	entryId,
	onBranch,
	checkpoint,
	onReply,
	text,
	messageText,
	copyText,
	streaming,
	...joined
}: {
	authorId?: string;
	authorName?: string;
	authorAvatar?: string;
	showActions?: boolean;
	compactActions?: boolean;
	entryId?: string;
	onReply?: ( entryId: string, text: string ) => void;
	text: string;
	messageText: string;

	copyText?: string;
	streaming?: boolean;
} & MessageMenuProps &
	Joined ) {
	return (
		<div
			className={ styles.assistantTurn }
			data-author-id={ authorId }
			data-message-id={ entryId }
			{ ...joinedAttributes( joined ) }
			{ ...{
				[ MESSAGE_TEXT_ATTRIBUTE ]: messageText,
				[ QUOTABLE_TEXT_ATTRIBUTE ]: true,
			} }
		>
			<div className={ styles.assistantText } { ...joinedAttributes( joined ) }>
				{ authorName && ! joined.joinedAbove && (
					<MessageAuthor name={ authorName } avatar={ authorAvatar } />
				) }
				<Markdown streaming={ streaming }>{ text }</Markdown>
			</div>
			{ showActions && (
				<MessageActions
					text={ copyText }
					compact={ compactActions }
					onBranch={ onBranch }
					checkpoint={ checkpoint }
					onReply={
						entryId && onReply && messageText && ! streaming && copyText
							? () => onReply( entryId, messageText )
							: undefined
					}
				/>
			) }
		</div>
	);
} );
