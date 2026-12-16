import toolStyles from '@/features/chats/tool-link/style.module.css';
import { chatMentionPattern } from '@/lib/chat-mention';
import { getMessagePreview, type ReplyReference } from '@studio/agent/protocol/reply-reference';
import { AttachmentChip, AttachmentChipTrigger, IconButton } from '@studio/ds';
import {
	MessageSquareTextIcon,
	AttachmentIcon,
	ReplyIcon,
	CodeIcon,
	BranchIcon,
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { memo, type ReactNode } from 'react';
import { RestoreToBeforeThis } from '@/features/checkpoints';
import { CopyButton } from '@/features/chats/copy-button';
import { Markdown } from '@/features/chats/markdown';
import { SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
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

export const UserTurn = memo( function UserTurn( {
	entryId,
	showActions,
	reply,
	onReply,
	onOpenReply,
	onOpenChat,
	text,
	attachments,
	annotation,
	checkpoint,
	checkpointError,
	...joined
}: {
	entryId?: string;
	showActions: boolean;
	reply?: ReplyReference;
	onReply?: () => void;
	onOpenReply?: ( reply: ReplyReference ) => void;
	onOpenChat?: ( sessionId: string ) => void;
	text: string;
	attachments?: StudioChatAttachmentSummary[];
	annotation?: StudioVisualAnnotationSummary;
	// Offered as "Restore to before this" on any message, not only the last one.
	checkpoint?: { siteId: string; id: string };
	checkpointError?: string;
} & Joined ) {
	const attachmentList = attachments?.length ? (
		<ul className={ styles.userAttachments }>
			{ attachments.map( ( attachment, index ) =>
				attachment.kind === 'image' && attachment.previewDataUrl ? (
					<li
						key={ `${ attachment.name }:${ index }` }
						className={ styles.userImageAttachment }
						title={ attachment.name }
					>
						<img
							className={ styles.userImageAttachmentContent }
							src={ attachment.previewDataUrl }
							alt={ attachment.name }
							{ ...{ [ SAVE_IMAGE_ATTRIBUTE ]: attachment.name } }
						/>
					</li>
				) : (
					<AttachmentChip
						key={ `${ attachment.name }:${ index }` }
						render={ <li /> }
						className={ styles.userAttachment }
						title={ attachment.name }
					>
						<AttachmentIcon kind={ attachment.kind } mimeType={ attachment.mimeType } />
						<span className={ styles.userAttachmentName }>{ attachment.name }</span>
					</AttachmentChip>
				)
			) }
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
								onOpenReply( reply );
							}
						} }
						title={ getMessagePreview( reply.excerpt ) }
					>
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
						<div className={ styles.userTextBody }>{ renderUserText( text, onOpenChat ) }</div>
					</div>
				) : (
					attachmentList ?? annotationChip
				) }
				{ ( showActions || checkpoint ) && (
					<MessageActions
						text={ showActions ? text : undefined }
						onReply={ showActions ? onReply : undefined }
					>
						{ checkpoint ? <RestoreToBeforeThis checkpoint={ checkpoint } /> : null }
					</MessageActions>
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
	onReply?: () => void;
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
			<div className={ styles.assistantText }>
				<Markdown streaming={ streaming }>{ text }</Markdown>
			</div>
			{ showActions && (
				<MessageActions text={ copyText } onReply={ onReply } onBranch={ onBranch } />
			) }
		</div>
	);
} );
