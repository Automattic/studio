import { isStudioCustomEntryOfType } from './sessions/entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface GalleryChange {
	id: string;
	attachmentId: number;
}

export type GalleryDestination = GalleryChange &
	( { kind: 'page' | 'post' | 'other'; title: string; url: string } | { kind: 'logo' | 'icon' } );

export interface GalleryUpdate {
	count: number;
	destinations?: GalleryDestination[];
	// Older chats recorded one undo for the whole edit.
	change?: GalleryChange;
	failed?: boolean;
}

export type GallerySave = GalleryUpdate | 'import-failed';

export function pendingGalleryChange( entries: SessionEntry[], id: string ) {
	if ( ! /^[a-f0-9-]{36}$/.test( id ) ) return;
	for ( let i = entries.length - 1; i >= 0; i-- ) {
		const entry = entries[ i ];
		if ( isStudioCustomEntryOfType( entry, 'studio.gallery_undone' ) && entry.data?.id === id )
			return;
		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) {
			const update = entry.data?.galleryUpdate;
			if ( ! update?.siteId ) continue;
			const change = update.destinations?.find( ( entry ) => entry.id === id ) ?? update.change;
			if ( change?.id === id && Number.isSafeInteger( change.attachmentId ) ) {
				return { siteId: update.siteId, change: { id, attachmentId: change.attachmentId } };
			}
		}
	}
}

// Each group of adjacent images has a starting attachment offset. The final
// index is the card inside that group, including for single-image messages.
export function galleryId( entryId: string, offset: number ) {
	return `${ entryId }:images:${ offset }`;
}

export function replyImageId( entryId: string ) {
	return 'reply-image:' + entryId;
}

// A gallery selection identifies the full source among any annotation captures.
export function gallerySourceId( entryId: string ) {
	return 'gallery-image:' + entryId;
}
