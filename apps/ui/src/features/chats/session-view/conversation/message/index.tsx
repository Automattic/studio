import { __ } from '@wordpress/i18n';
import { ImageIcon } from 'lucide-react';
import { memo } from 'react';
import { CopyButton } from '@/features/chats/copy-button';
import { Markdown } from '@/features/chats/markdown';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import { SCROLL_ANCHOR_ATTRIBUTE } from '@/features/chats/session-view/use-anchored-scroll';
import {
	MESSAGE_TEXT_ATTRIBUTE,
	QUOTABLE_TEXT_ATTRIBUTE,
} from '@/features/chats/use-text-context-menu';
import { FileTextIcon, CodeIcon } from '@/lib/icons';
import { AttachmentChip } from '@/lib/ui';
import styles from './style.module.css';
import type { StudioChatAttachmentSummary } from '@studio/agent/protocol/sessions/entry-types';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';

export const UserTurn = memo( function UserTurn( {
	text,
	messageMatch,
	attachments,
	annotation,
	...joined
}: {
	text: string;
	messageMatch?: boolean;
	attachments?: StudioChatAttachmentSummary[];
	annotation?: StudioVisualAnnotationSummary;
} & Joined ) {
	const hasElementReference = Boolean(
		annotation?.tag || ( annotation?.elementLabel && ! annotation.imageIds?.length )
	);
	return (
		<div
			className={ styles.userTurn }
			data-message-match={ messageMatch || undefined }
			tabIndex={ messageMatch ? -1 : undefined }
			{ ...joinedAttributes( joined ) }
			{ ...{ [ MESSAGE_TEXT_ATTRIBUTE ]: text, [ SCROLL_ANCHOR_ATTRIBUTE ]: '' } }
		>
			{ text || attachments?.length ? (
				<div className={ styles.userTextRow }>
					{ text ? (
						<CopyButton
							className={ styles.messageActions }
							size="icon-sm"
							text={ text }
							label={ __( 'Copy message' ) }
						/>
					) : null }
					<div className={ styles.userText } data-side="user" { ...joinedAttributes( joined ) }>
						{ attachments?.length ? (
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
											/>
										</li>
									) : (
										<li
											key={ `${ attachment.name }:${ index }` }
											className={ styles.userAttachment }
										>
											<span className={ styles.userAttachmentPreview }>
												{ attachment.kind === 'image' ? <ImageIcon /> : <FileTextIcon /> }
											</span>
											<span className={ styles.userAttachmentName } title={ attachment.name }>
												{ attachment.name }
											</span>
										</li>
									)
								) }
							</ul>
						) : null }
						{ text ? <div className={ styles.userTextBody }>{ text }</div> : null }
					</div>
				</div>
			) : null }
			{ hasElementReference && annotation ? (
				<AttachmentChip
					className={ styles.annotationAttachment }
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
			) : null }
		</div>
	);
} );

export const AssistantText = memo( function AssistantText( {
	text,
	messageMatch,
	messageText,
	copyText,
	streaming,
	...joined
}: {
	text: string;
	messageMatch?: boolean;
	messageText: string;
	copyText?: string;
	streaming?: boolean;
} & Joined ) {
	return (
		<div
			className={ styles.assistantTurn }
			data-message-match={ messageMatch || undefined }
			tabIndex={ messageMatch ? -1 : undefined }
			{ ...joinedAttributes( joined ) }
			{ ...{
				[ MESSAGE_TEXT_ATTRIBUTE ]: messageText,
				[ QUOTABLE_TEXT_ATTRIBUTE ]: true,
			} }
		>
			<div className={ styles.assistantBubble } { ...joinedAttributes( joined ) }>
				<Markdown streaming={ streaming }>{ text }</Markdown>
			</div>
			{ copyText ? (
				<CopyButton
					className={ styles.messageActions }
					size="icon-sm"
					text={ copyText }
					label={ __( 'Copy message' ) }
				/>
			) : null }
		</div>
	);
} );
