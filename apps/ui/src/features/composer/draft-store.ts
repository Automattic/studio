import { useLayoutEffect } from 'react';
import { createStoredMap } from '@/lib/stored-map';
import type { ComposerAttachment } from '@studio/agent/protocol/composer-attachments';

export interface ComposerDraft {
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
	text: string;
	attachments: ComposerAttachment[];
}

const drafts = createStoredMap< ComposerDraft >( 'studio-ui-composer-draft:', { delayMs: 500 } );

// A file being read counts as draft content, but cannot be restored from storage.
const draftsWithPendingAttachments = new Set< string >();

export function usePendingDraftAttachments( draftKey: string | undefined, pending: boolean ) {
	useLayoutEffect( () => {
		if ( ! draftKey || ! pending ) return;
		draftsWithPendingAttachments.add( draftKey );
		return () => {
			draftsWithPendingAttachments.delete( draftKey );
		};
	}, [ draftKey, pending ] );
}

export function hasComposerDraft( draftKey: string ): boolean {
	return draftsWithPendingAttachments.has( draftKey ) || !! drafts.get( draftKey );
}

export function getComposerDraft( sessionId: string | undefined ): ComposerDraft {
	return ( sessionId && drafts.get( sessionId ) ) || { text: '', attachments: [] };
}

export function saveComposerDraft( sessionId: string | undefined, draft: ComposerDraft ): void {
	if ( ! sessionId ) {
		return;
	}
	if ( ! draft.text && draft.attachments.length === 0 && ! draft.reply ) {
		drafts.delete( sessionId );
	} else {
		drafts.set( sessionId, draft );
	}
}

export function clearComposerDrafts(): void {
	draftsWithPendingAttachments.clear();
	drafts.clear();
}
