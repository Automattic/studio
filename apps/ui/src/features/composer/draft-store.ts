import { useLayoutEffect, useRef } from 'react';
import { createStoredMap } from '@/lib/stored-map';
import type { ComposerAttachment } from '@studio/agent/protocol/composer-attachments';
import type { useComposerAttachments } from '@/data/use-composer-attachments';

// The channel message a draft answers in a thread instead of in the channel.
export interface ThreadTarget {
	id: string;
	name: string;
	text: string;
}

export interface ComposerDraft {
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
	thread?: ThreadTarget;
	text: string;
	attachments: ComposerAttachment[];
}

const drafts = createStoredMap< ComposerDraft >( 'studio-ui-composer-draft:', { delayMs: 500 } );

// Keep unfinished reads in memory with their own draft across navigation.
const interruptedFiles = new Map< string, ( File | string )[] >();
const draftsWithPendingAttachments = new Set< string >();

export function usePendingDraftAttachments(
	draftKey: string | undefined,
	{ pendingAttachments, hasFailedAttachment, addFiles }: ReturnType< typeof useComposerAttachments >
) {
	const latest = useRef( pendingAttachments );
	useLayoutEffect( () => {
		latest.current = pendingAttachments;
	}, [ pendingAttachments ] );
	useLayoutEffect( () => {
		if ( ! draftKey ) return;
		const files = interruptedFiles.get( draftKey );
		if ( files ) {
			interruptedFiles.delete( draftKey );
			void addFiles( files );
		}
		return () => {
			if ( ! latest.current.length ) return;
			interruptedFiles.set(
				draftKey,
				latest.current.map( ( item ) => item.source )
			);
			for ( const item of latest.current ) item.cancel();
		};
	}, [ draftKey, addFiles ] );

	const pending = pendingAttachments.length > 0 || hasFailedAttachment;
	useLayoutEffect( () => {
		if ( ! draftKey || ! pending ) return;
		draftsWithPendingAttachments.add( draftKey );
		return () => {
			draftsWithPendingAttachments.delete( draftKey );
		};
	}, [ draftKey, pending ] );
}

export function hasComposerDraft( draftKey: string ): boolean {
	return (
		interruptedFiles.has( draftKey ) ||
		draftsWithPendingAttachments.has( draftKey ) ||
		!! drafts.get( draftKey )
	);
}

export function getComposerDraft( sessionId: string | undefined ): ComposerDraft {
	return ( sessionId && drafts.get( sessionId ) ) || { text: '', attachments: [] };
}

export function saveComposerDraft( sessionId: string | undefined, draft: ComposerDraft ): void {
	if ( ! sessionId ) {
		return;
	}
	if ( ! draft.text && draft.attachments.length === 0 && ! draft.reply && ! draft.thread ) {
		drafts.delete( sessionId );
	} else {
		drafts.set( sessionId, draft );
	}
}

export function clearComposerDraft( key: string ): void {
	interruptedFiles.delete( key );
	draftsWithPendingAttachments.delete( key );
	drafts.delete( key );
}

export function clearComposerDrafts(): void {
	interruptedFiles.clear();
	draftsWithPendingAttachments.clear();
	drafts.clear();
}
