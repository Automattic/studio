import { getMessagePreview, type ReplyReference } from '@studio/agent/protocol/reply-reference';
import { AttachmentChip, AttachmentChipTrigger, IconButton } from '@studio/ds';
import { AttachmentIcon, ReplyIcon, CodeIcon, BranchIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { memo, type ReactNode } from 'react';
import { RestoreToBeforeThis } from '@/features/checkpoints';
import { CopyButton } from '@/features/chats/copy-button';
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

function MessageActions( {
	text,
	onReply,
	onBranch,
	children,
}: {
	text?: string;
	onReply?: () => void;
	onBranch?: () => void;
	children?: ReactNode;
} ) {
	if ( ! text && ! onReply && ! onBranch && ! children ) return null;
	return (
		<div className={ styles.messageActions }>
			{ children }
			{ text ? (
				<CopyButton
					size="sm"
					keepTooltipOpenOnCopy={ false }
					text={ text }
					label={ __( 'Copy message' ) }
				/>
			) : null }
			{ onReply ? (
				<IconButton
					size="sm"
					variant="muted-ghost"
					icon={ <ReplyIcon className={ styles.replyIcon } /> }
					label={ __( 'Reply' ) }
					onClick={ onReply }
				/>
			) : null }
			{ onBranch ? (
				<IconButton
					size="sm"
					variant="muted-ghost"
					icon={ <BranchIcon /> }
					label={ __( 'Branch in new chat' ) }
					onClick={ onBranch }
				/>
			) : null }
		</div>
	);
}

export const UserTurn = memo( function UserTurn( {
	entryId,
	showActions,
	readAt,
	locale,
	reply,
	onReply,
	onOpenReply,

	text,
	attachments,
	annotation,
	checkpoint,
	checkpointError,
	...joined
}: {
	entryId?: string;
	showActions: boolean;
	readAt?: number;
	locale?: string;
	reply?: ReplyReference;
	onReply?: ( entryId: string, text: string, file?: File ) => void;

	onOpenReply?: ( reply: ReplyReference, origin?: string ) => void;
	text: string;
	attachments?: StudioChatAttachmentSummary[];
	annotation?: StudioVisualAnnotationSummary;
	// Offered as "Restore to before this" on any message, not only the last one.
	checkpoint?: { siteId: string; id: string };
	checkpointError?: string;
} & Joined ) {
	const attachmentList = attachments?.length ? (
		<ul className={ styles.userAttachments }>
			{ attachments.map( ( attachment, index ) => {
				if ( attachment.kind === 'image' && attachment.previewDataUrl ) {
					if ( isThumbnail( attachments[ index - 1 ] ) ) return null;
					const images = [];
					for ( const image of attachments.slice( index ) ) {
						if ( image.kind !== 'image' || ! image.previewDataUrl ) break;
						images.push( { name: image.name, label: image.name, src: image.previewDataUrl } );
					}
					const sourceId = entryId && images.length > 1 ? entryId + ':images:' + index : undefined;
					return (
						<li className={ styles.userImageAttachment } key={ index }>
							<ImageGallery
								compact
								sourceId={ sourceId }
								images={ images }
								onReply={
									entryId && onReply
										? ( position, label, file ) =>
												onReply( sourceId ? sourceId + '-' + position : entryId, label, file )
										: undefined
								}
							/>
						</li>
					);
				}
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
	const thumbnailAboveText = isThumbnail( attachments?.at( -1 ) );
	const referenceJoinedAbove = text && attachmentList ? ! thumbnailAboveText : joined.joinedAbove;
	const referenceJoinedBelow =
		text || ! attachmentList
			? Boolean( text ) || joined.joinedBelow
			: ! isThumbnail( attachments?.[ 0 ] );
	const annotationChip =
		annotation && hasElementReference( annotation ) ? (
			<AttachmentChip
				variant="outline"
				className={ styles.referenceChip }
				data-side="user"
				{ ...joinedAttributes( {
					joinedAbove: referenceJoinedAbove || Boolean( reply ),
					joinedBelow: referenceJoinedBelow,
				} ) }
				font="mono"
				title={ [ annotation.elementLabel ?? `<${ annotation.tag }>`, annotation.nearbyText ]
					.filter( Boolean )
					.join( ' · ' ) }
			>
				<CodeIcon aria-hidden="true" />
				<span className={ styles.annotationElementTag }>
					{ annotation.elementLabel ?? `<${ annotation.tag }>` }
				</span>
				{ annotation.nearbyText ? (
					<span className={ styles.annotationElementText }>{ annotation.nearbyText }</span>
				) : null }
			</AttachmentChip>
		) : null;
	return (
		<div
			className={ styles.userTurn }
			data-message-id={ entryId }
			{ ...joinedAttributes( joined ) }
			{ ...{ [ MESSAGE_TEXT_ATTRIBUTE ]: text, [ SCROLL_ANCHOR_ATTRIBUTE ]: '' } }
		>
			{ text && attachmentList }
			{ reply ? (
				<AttachmentChip
					variant="outline"
					className={ styles.referenceChip }
					data-side="user"
					{ ...joinedAttributes( {
						joinedAbove: referenceJoinedAbove,
						joinedBelow: referenceJoinedBelow || Boolean( annotationChip ),
					} ) }
				>
					<AttachmentChipTrigger
						nativeButton={ false }
						role="link"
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
								onOpenReply( reply, entryId );
							}
						} }
						title={ getMessagePreview( reply.excerpt ) }
					>
						<ReplyIcon className={ styles.replyIcon } />
						<span className={ styles.replyExcerptText }>
							{ getMessagePreview( reply.excerpt ) }
						</span>
					</AttachmentChipTrigger>
				</AttachmentChip>
			) : null }
			{ ( text || attachmentList ) && annotationChip }
			<div className={ styles.userMessageRow }>
				{ text ? (
					<div
						className={ styles.userText }
						data-side="user"
						{ ...joinedAttributes( {
							...joined,
							joinedAbove:
								Boolean( reply || annotationChip ) ||
								( joined.joinedAbove && ! thumbnailAboveText ),
						} ) }
					>
						<div className={ styles.userTextBody }>{ text }</div>
					</div>
				) : (
					attachmentList ?? annotationChip
				) }
				{ ( showActions || checkpoint ) && (
					<MessageActions
						text={ showActions ? text : undefined }
						onReply={
							showActions && entryId && onReply
								? () =>
										onReply(
											entryId,
											text ||
												attachments?.map( ( a ) => a.name ).join( ', ' ) ||
												annotation?.elementLabel ||
												__( 'Attachment' )
										)
								: undefined
						}
					>
						{ checkpoint ? <RestoreToBeforeThis checkpoint={ checkpoint } /> : null }
					</MessageActions>
				) }
			</div>
			{ readAt !== undefined && (
				<time className={ styles.receipt } dateTime={ new Date( readAt ).toISOString() }>
					{ /* translators: %s: local time when the agent first responded. */ }
					{ sprintf(
						__( 'Read %s' ),
						new Date( readAt ).toLocaleTimeString( locale, { timeStyle: 'short' } )
					) }
				</time>
			) }
			{ checkpointError ? (
				<p className={ styles.checkpointNote }>
					{ __( 'No checkpoint was saved for this message.' ) }
				</p>
			) : null }
		</div>
	);
} );

export const AssistantText = memo( function AssistantText( {
	showActions = true,
	actionsVisible = false,
	entryId,
	onBranch,
	onReply,
	text,
	messageText,
	copyText,
	streaming,
	...joined
}: {
	showActions?: boolean;
	actionsVisible?: boolean;
	entryId?: string;
	onReply?: ( entryId: string, text: string, file?: File ) => void;
	text: string;
	messageText: string;
	onBranch?: () => void;
	copyText?: string;
	streaming?: boolean;
} & Joined ) {
	return (
		<div
			className={ styles.assistantTurn }
			data-actions-visible={ actionsVisible || undefined }
			data-message-id={ entryId }
			{ ...joinedAttributes( joined ) }
			{ ...{
				[ MESSAGE_TEXT_ATTRIBUTE ]: messageText,
				[ QUOTABLE_TEXT_ATTRIBUTE ]: true,
			} }
		>
			<div className={ styles.assistantText } { ...joinedAttributes( joined ) }>
				<Markdown streaming={ streaming }>{ text }</Markdown>
			</div>
			{ showActions && (
				<MessageActions
					text={ copyText }
					onReply={
						entryId && onReply && messageText && ! streaming && copyText
							? () => onReply( entryId, messageText )
							: undefined
					}
					onBranch={ onBranch }
				/>
			) }
		</div>
	);
} );
