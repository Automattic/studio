import type { ComposerEditorHandle } from './skill-editor';
import { useImperativeHandle, type Dispatch, type Ref, type SetStateAction } from 'react';
import {
	toComposerSendAttachments,
	type ComposerAttachment,
	type ComposerSendAttachments,
} from '@/data/use-composer-attachments';
import { toComposerDraftAttachments } from '@/features/composer/composer-submission';
import type { ComposerDraftEdit } from './use-composer-draft-edit';
import type { StudioChatFileAttachment, StudioChatImage } from '@/data/core';

/**
 * Imperative API surfaced via the Composer's forwarded ref. Lets parents
 * (a quoted selection, a reopened queued prompt) inject a draft without
 * making the value a controlled prop — the latter would re-render the entire
 * SessionView (and the heavy Conversation tree) on every keystroke.
 */
export interface ComposerHandle {
	editDraft( edit: ComposerDraftEdit ): void;
	setReply( reply: import('@studio/agent/protocol/reply-reference').ReplyReference ): void;
	appendDraft( text: string ): void;
	replaceDraft(
		text: string,
		options?: {
			reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
			images?: StudioChatImage[];
			files?: StudioChatFileAttachment[];
		}
	): void;
	getSubmission(): { prompt: string; attachments: ComposerSendAttachments } | null;
	focus(): void;
	send(): Promise< void >;
}

export function useComposerHandle(
	ref: Ref< ComposerHandle >,
	{
		value,
		setValue,
		setReply,
		attachments,
		restoreAttachments,
		textareaRef,
		send,
		editDraft,
	}: {
		setReply: (
			reply: import('@studio/agent/protocol/reply-reference').ReplyReference | undefined
		) => void;
		value: string;
		setValue: Dispatch< SetStateAction< string > >;
		attachments: ComposerAttachment[];
		restoreAttachments: ( attachments: ComposerAttachment[] ) => void;
		textareaRef: { current: ComposerEditorHandle | null };
		send: () => Promise< void >;
		editDraft: ( edit: ComposerDraftEdit ) => void;
	}
) {
	useImperativeHandle(
		ref,
		() => ( {
			editDraft( edit ) {
				editDraft( edit );
				queueMicrotask( () => textareaRef.current?.focusAtEnd() );
			},
			setReply( reply ) {
				setReply( reply );
				queueMicrotask( () => textareaRef.current?.focusAtEnd() );
			},
			appendDraft( text ) {
				if ( ! text ) return;
				setValue( ( current ) =>
					current.trim() ? `${ current.trimEnd() }\n\n${ text }` : text
				);
				// Defer focus to the next paint so the textarea reflects the
				// new value before we move the caret to the end.
				queueMicrotask( () => textareaRef.current?.focusAtEnd() );
			},
			replaceDraft( text, options ) {
				setReply( options?.reply );
				setValue( text );
				restoreAttachments( toComposerDraftAttachments( options ?? {} ) );
				queueMicrotask( () => textareaRef.current?.focusAtEnd() );
			},
			getSubmission() {
				const prompt = value.trim();
				if ( ! prompt && attachments.length === 0 ) return null;
				return { prompt, attachments: toComposerSendAttachments( attachments ) };
			},
			focus() {
				textareaRef.current?.focusAtEnd();
			},
			send,
		} ),
		[ editDraft, setReply, restoreAttachments, value, attachments, send, setValue, textareaRef ]
	);
}
