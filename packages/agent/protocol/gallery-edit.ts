import { isStudioCustomEntryOfType } from './sessions/entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface GalleryChange {
	id: string;
	attachmentId: number;
}

export interface GalleryUpdate {
	count: number;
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
			if (
				update?.change?.id === id &&
				Number.isSafeInteger( update.change.attachmentId ) &&
				update.siteId
			) {
				return { siteId: update.siteId, change: update.change };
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
