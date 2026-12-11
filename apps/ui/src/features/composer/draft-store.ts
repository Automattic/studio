import { createStoredMap } from '@/lib/stored-map';
import type { ComposerAttachment } from '@studio/agent/protocol/composer-attachments';

export interface ComposerDraft {
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
	text: string;
	attachments: ComposerAttachment[];
}

const drafts = createStoredMap< ComposerDraft >( 'studio-ui-composer-draft:', { delayMs: 500 } );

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
	drafts.clear();
}
