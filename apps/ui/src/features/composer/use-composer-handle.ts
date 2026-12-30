import type { ComposerEditorHandle } from './skill-editor';
import { useImperativeHandle, useRef, type Dispatch, type Ref, type SetStateAction } from 'react';
import {
	toComposerSendAttachments,
	type ComposerAttachment,
	type ComposerSendAttachments,
} from '@/data/use-composer-attachments';
import { toComposerDraftAttachments } from '@/features/composer/composer-submission';
import type { ComposerDraftEdit } from './use-composer-draft-edit';
import type { ThreadTarget } from './draft-store';
import type { ReplyReference } from '@studio/agent/protocol/reply-reference';
import type { StudioChatFileAttachment, StudioChatImage } from '@/data/core';

/**
 * Imperative API surfaced via the Composer's forwarded ref. Lets parents
 * (a quoted selection, a reopened queued prompt) inject a draft without
 * making the value a controlled prop — the latter would re-render the entire
 * SessionView (and the heavy Conversation tree) on every keystroke.
 */
export interface ComposerHandle {
	editDraft( edit: ComposerDraftEdit ): void;
	setReply( reply: ReplyReference ): void;
	setThread( thread: ThreadTarget ): void;
	setReplyDraft( reply: ReplyReference, text: string ): void;
	appendDraft( text: string ): void;
	/** Adds a mention, as if it was typed at the end. */
	addMention( mention: string ): void;
	replaceDraft(
		text: string,
		options?: {
			reply?: ReplyReference;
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
		reply,
		value,
		setValue,
		setReply,
		setThread,
		attachments,
		restoreAttachments,
		textareaRef,
		send,
		editDraft,
	}: {
		reply?: ReplyReference;
		setReply: ( reply: ReplyReference | undefined ) => void;
		setThread: ( thread: ThreadTarget ) => void;
		value: string;
		setValue: Dispatch< SetStateAction< string > >;
		attachments: ComposerAttachment[];
		restoreAttachments: ( attachments: ComposerAttachment[] ) => void;
		textareaRef: { current: ComposerEditorHandle | null };
		send: () => Promise< void >;
		editDraft: ( edit: ComposerDraftEdit ) => void;
	}
) {
	const stagedReply = useRef< { reference: ReplyReference; text: string } | undefined >(
		undefined
	);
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
			setThread( thread ) {
				setThread( thread );
				queueMicrotask( () => textareaRef.current?.focusAtEnd() );
			},
			setReplyDraft( reference, text ) {
				const previous = stagedReply.current;
				const previousText =
					previous && sameReply( reply, previous.reference ) ? previous.text : '';
				if ( ! text && ( ! previousText || ! sameReply( reply, reference ) ) ) return;
				setValue( ( current ) => {
					const prefix = `${ previousText }\n\n`;
					// Replace only the generated selection, keeping text the user edited.
					const draft =
						current === previousText
							? ''
							: previousText && current.startsWith( prefix )
							? current.slice( prefix.length )
							: current;
					return text && draft ? `${ text }\n\n${ draft }` : text || draft;
				} );
				setReply( text ? reference : undefined );
				stagedReply.current = text ? { reference, text } : undefined;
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
			addMention( mention ) {
				setValue( ( current ) => `${ current }${ /\S$/.test( current ) ? ' ' : '' }${ mention } ` );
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
		[
			editDraft,
			reply,
			setReply,
			setThread,
			restoreAttachments,
			value,
			attachments,
			send,
			setValue,
			textareaRef,
		]
	);
}

function sameReply( current: ReplyReference | undefined, reference: ReplyReference ) {
	return current?.sessionId === reference.sessionId && current.entryId === reference.entryId;
}
