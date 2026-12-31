import { attachmentRows } from '../image-gallery/rows';
import { useConnector, type SiteDetails } from '@/data/core';
import { useSiteAddress } from '@/data/queries/use-site-file';
import { galleryId, imageEntry } from '@/data/image-reply';
import toolStyles from '@/features/chats/tool-link/style.module.css';
import { mentionPattern } from '@studio/agent/protocol/bot-mention';
import { AgentAvatar } from '@/lib/agent-avatar';
import { AuthorMenu } from '@/features/chats/author-menu';
import { SiteImage, useServerLink } from '@/features/chats/site-files';
import { chatMentionPattern } from '@/lib/chat-mention';
import { getMessagePreview, type ReplyReference } from '@studio/agent/protocol/reply-reference';
import { AttachmentChip, AttachmentChipTrigger } from '@studio/ds';
import { MessageSquareTextIcon, AttachmentIcon, ClockIcon, CodeIcon } from '@studio/ds/icons';
import { isSiteFileUrl, type SiteConversationFile } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { memo, type ComponentProps, type ReactNode } from 'react';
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

function renderUserText( message: string, onOpenChat?: ( sessionId: string ) => void ) {
	const text = message.replace( mentionPattern, '@$1' );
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

function FileChip( {
	url,
	filename,
	mediaType,
	...props
}: SiteConversationFile & ComponentProps< typeof AttachmentChip > ) {
	return (
		<AttachmentChip
			render={ <a href={ url } target="_blank" rel="noopener noreferrer" /> }
			className={ styles.userAttachment }
			title={ filename }
			{ ...props }
		>
			<AttachmentIcon kind="file" mimeType={ mediaType } />
			<span className={ styles.userAttachmentName }>{ filename }</span>
		</AttachmentChip>
	);
}

function ServerFileChip( { site, file }: { site: SiteDetails; file: SiteConversationFile } ) {
	return <FileChip { ...file } { ...useServerLink( site, file.url, file.filename ) } />;
}

function SiteFileChip( file: SiteConversationFile ) {
	const connector = useConnector();
	const { serverSite } = useSiteAddress( file.url );
	if ( serverSite ) return <ServerFileChip site={ serverSite } file={ file } />;
	return (
		<FileChip
			{ ...file }
			// The Desktop app drops plain `target="_blank"` navigations.
			onClick={ ( event ) => {
				event.preventDefault();
				void connector.openExternalUrl( file.url );
			} }
		/>
	);
}

export function MessageAttachments( { files }: { files?: SiteConversationFile[] } ) {
	const safe = files?.filter( ( file ) => isSiteFileUrl( file.url ) );
	if ( ! safe?.length ) return null;
	return (
		<ul className={ styles.userAttachments } aria-label={ __( 'Attachments' ) }>
			{ safe.map( ( file, index ) => (
				<li key={ index }>
					{ /* The file's link stays below, so an image that can't load isn't an error. */ }
					{ file.mediaType.startsWith( 'image/' ) && (
						<SiteImage
							className={ styles.fileImage }
							src={ file.url }
							alt={ file.filename }
							loading="lazy"
							decoding="async"
							referrerPolicy="no-referrer"
						/>
					) }
					<SiteFileChip { ...file } />
				</li>
			) ) }
		</ul>
	);
}

export const UserTurn = memo( function UserTurn( {
	entryId,
	showActions,
	authorName,
	peer,
	compactActions,
	threadAction,
	threadRow,
	reply,
	onReply,
	onOpenReply,
	onOpenChat,
	text,
	automation,
	attachments,
	files,
	replyPreview,
	annotation,
	checkpointError,
	...joined
}: {
	entryId?: string;
	showActions: boolean;
	authorName?: string;
	peer?: boolean;
	compactActions?: boolean;
	threadAction?: ComponentProps< typeof MessageActions >[ 'threadAction' ];
	threadRow?: import('react').ReactNode;
	reply?: ReplyReference;
	onReply?: ( entryId: string, text: string, imageId?: string ) => void;

	onOpenReply?: ( reply: ReplyReference ) => void;
	onOpenChat?: ( sessionId: string ) => void;
	text: string;
	// The name of the automation that sent it.
	automation?: string;
	attachments?: StudioChatAttachmentSummary[];
	files?: SiteConversationFile[];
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
			role={ authorName ? 'group' : undefined }
			aria-label={ authorName }
			data-peer={ peer || undefined }
			data-gallery-only={ galleryOnly || undefined }
			data-automation={ automation ? '' : undefined }
			data-message-id={ entryId }
			{ ...joinedAttributes( joined ) }
			{ ...{ [ MESSAGE_TEXT_ATTRIBUTE ]: text, [ SCROLL_ANCHOR_ATTRIBUTE ]: '' } }
		>
			<MessageAttachments files={ files } />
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
						data-side={ automation ? undefined : peer ? 'peer' : 'user' }
						{ ...joinedAttributes( {
							...joined,
							joinedAbove:
								Boolean( referenceLabel && ! imageReply ) ||
								( joined.joinedAbove && ! thumbnailAboveText ),
						} ) }
					>
						{ automation && (
							<div className={ styles.agentName }>
								<ClockIcon aria-hidden="true" width="1em" height="1em" />
								{ automation }
							</div>
						) }
						<div className={ styles.userTextBody }>
							{ peer ? text.replace( mentionPattern, '@$1' ) : renderUserText( text, onOpenChat ) }
						</div>
					</div>
				) : (
					attachmentList
				) }
				{ showActions && (
					<MessageActions
						text={ text }
						threadAction={ threadAction }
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
			{ threadRow }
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
	compactActions,
	threadAction,
	threadRow,
	entryId,
	onBranch,
	checkpoint,
	onReply,
	text,
	messageText,
	authorName,
	agentId,
	agentName,
	agentIcon,
	showAvatar,
	copyText,
	files,
	streaming,
	...joined
}: {
	showActions?: boolean;
	compactActions?: boolean;
	threadAction?: ComponentProps< typeof MessageActions >[ 'threadAction' ];
	threadRow?: import('react').ReactNode;
	entryId?: string;
	onReply?: ( entryId: string, text: string ) => void;
	text: string;
	messageText: string;
	authorName?: string;
	agentId?: string;
	agentName?: string;
	agentIcon?: string;
	showAvatar?: boolean;
	copyText?: string;
	files?: SiteConversationFile[];
	streaming?: boolean;
} & MessageMenuProps &
	Joined ) {
	return (
		<div
			className={ styles.assistantTurn }
			role={ authorName ? 'group' : undefined }
			aria-label={ authorName }
			data-message-id={ entryId }
			{ ...joinedAttributes( joined ) }
			{ ...{
				[ MESSAGE_TEXT_ATTRIBUTE ]: messageText,
				[ QUOTABLE_TEXT_ATTRIBUTE ]: true,
			} }
		>
			<div className={ styles.assistantText } { ...joinedAttributes( joined ) }>
				{ agentName && (
					<AuthorMenu
						author={ { type: 'bot', id: agentId, name: agentName } }
						className={ styles.agentName }
					>
						{ showAvatar && <AgentAvatar name={ agentName } icon={ agentIcon } /> }
						{ agentName }
					</AuthorMenu>
				) }
				{ text && <Markdown streaming={ streaming }>{ text }</Markdown> }
				<MessageAttachments files={ files } />
			</div>
			{ showActions && (
				<MessageActions
					text={ copyText }
					threadAction={ threadAction }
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
			{ threadRow }
		</div>
	);
} );
