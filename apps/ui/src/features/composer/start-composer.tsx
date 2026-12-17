import { STUDIO_CHAT_IMAGE_MIME_TYPES } from '@studio/agent/protocol/chat-images';
import { DropOverlay, IconButton, InputGroup, VisuallyHidden } from '@studio/ds';
import { PlusIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useEffect, useRef, useState } from 'react';
import { isImeComposing } from '@/lib/keyboard';
import { AttachmentChips } from './attachment-chips';
import { SkillEditor, type ComposerEditorHandle } from './skill-editor';
import { SendButton } from './submit-button';
import { useDraftAttachments } from './use-draft-attachments';
import styles from './style.module.css';
import type { ComposerAttachment } from '@/data/use-composer-attachments';

export interface SitePrompt {
	prompt: string;
	attachments?: ComposerAttachment[];
}

// Before there is a site or chat, the composer has no model, commands or session draft.
export function StartComposer( {
	initial,
	error,
	onSend,
}: {
	initial?: SitePrompt;
	error?: string;
	onSend: ( draft: SitePrompt ) => void;
} ) {
	const [ sendError, setSendError ] = useState( error );
	const [ value, setValue ] = useState( initial?.prompt ?? '' );
	const [ shell, setShell ] = useState< HTMLDivElement | null >( null );
	const editor = useRef< ComposerEditorHandle >( null );
	const fileInput = useRef< HTMLInputElement >( null );
	const {
		attachments,
		pendingAttachments,
		attachmentError,
		attachmentStatus,
		removeShownAttachment,
		focusComposer,
		isDraggingFiles,
		onFileInputChange,
		pasteHandlers,
	} = useDraftAttachments( {
		initialAttachments: initial?.attachments ?? [],
		textareaRef: editor,
		dropTarget: shell,
	} );
	useEffect( () => {
		editor.current?.focusAtEnd();
	}, [] );
	const prompt = value.trim();
	const invalid = prompt.length > 4000 || prompt.includes( '\0' );
	const canSend = !! prompt && ! invalid && ! pendingAttachments.length;
	const send = () => {
		if ( canSend ) onSend( { prompt, attachments } );
	};
	const placeholder = __( 'Describe your site…' );
	return (
		<div className={ styles.start }>
			<h1 className={ styles.startTitle }>{ __( 'What would you like to build?' ) }</h1>
			<div className={ styles.root }>
				<InputGroup
					ref={ setShell }
					data-control-shape="round"
					variant="composer"
					data-chat
					className={ styles.shell }
					onMouseDown={ ( event ) => {
						if ( event.target === event.currentTarget ) {
							event.preventDefault();
							focusComposer();
						}
					} }
				>
					{ isDraggingFiles && <DropOverlay>{ __( 'Drop to attach' ) }</DropOverlay> }
					{ ( attachments.length > 0 || pendingAttachments.length > 0 ) && (
						<AttachmentChips
							attachments={ attachments }
							pendingAttachments={ pendingAttachments }
							onReturnFocus={ focusComposer }
							annotationsAttachment={ null }
							onRemove={ ( attachment ) => {
								setSendError( undefined );
								removeShownAttachment( attachment );
							} }
						/>
					) }
					<div className={ styles.inputArea }>
						{ ! value && (
							<span className={ styles.placeholder } aria-hidden="true">
								{ placeholder }
							</span>
						) }
						<SkillEditor
							ref={ editor }
							skills={ [] }
							value={ value }
							onChange={ ( text ) => {
								setSendError( undefined );
								setValue( text );
							} }
							placeholder={ placeholder }
							aria={ { 'aria-label': __( 'Describe your site' ), 'aria-expanded': false } }
							onPaste={ pasteHandlers.onPaste }
							onKeyDown={ ( event ) => {
								if ( event.key === 'Enter' && ! event.shiftKey && ! isImeComposing( event ) ) {
									event.preventDefault();
									send();
								}
							} }
						/>
					</div>
					<div className={ styles.leftActions }>
						<IconButton
							label={ __( 'Add images' ) }
							icon={ <PlusIcon /> }
							onClick={ () => fileInput.current?.click() }
						/>
						<input
							ref={ fileInput }
							type="file"
							multiple
							accept={ STUDIO_CHAT_IMAGE_MIME_TYPES.join( ',' ) }
							className={ styles.fileInput }
							aria-label={ __( 'Upload attachments' ) }
							onChange={ onFileInputChange }
						/>
					</div>
					<div className={ styles.rightActions }>
						<SendButton
							label={ __( 'Create site and send message' ) }
							canSend={ canSend }
							feedback={ null }
							onSend={ send }
						/>
					</div>
				</InputGroup>
				<VisuallyHidden role="status">{ attachmentStatus }</VisuallyHidden>
				{ ( invalid || attachmentError || sendError ) && (
					<div role="alert" className={ styles.startError }>
						{ invalid
							? __( 'Enter a prompt of up to 4,000 characters.' )
							: attachmentError || sendError }
					</div>
				) }
			</div>
		</div>
	);
}
