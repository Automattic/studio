import { artifactRows, attachmentRows } from './rows';
import type { TranscriptItem } from '../transcript-items';
import { gallerySourceId } from '@studio/agent/protocol/gallery-edit';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { validateStudioChatImages } from '@studio/agent/protocol/chat-images';
import { createContext } from 'react';
import { galleryId, type ReplyImage } from '@/data/image-reply';
import type { SessionEntry } from '@/data/core';
import type { SendMessageOptions } from '@/data/agent-runs/store';
import type { GalleryImage } from './preview';

// The full source is needed even when the note itself contains only a crop.
export function gallerySubmission( options: SendMessageOptions, source: ReplyImage ) {
	const entry = source.entryId;
	if ( ! entry || options.reply?.entryId !== entry ) return options;
	const images = [ ...( options.images ?? [] ) ];
	const index = images.findIndex( ( image ) => image.dataBase64 === source.dataBase64 );
	const id = gallerySourceId( entry );
	const previous = images[ index ]?.id;
	if ( index < 0 ) images.push( { ...source, id } );
	else images[ index ] = { ...images[ index ], id };
	validateStudioChatImages( images );
	return {
		...options,
		delivery: 'queue' as const,
		images,
		visualAnnotations: options.visualAnnotations?.map( ( note ) => ( {
			...note,
			imageIds: note.imageIds?.map( ( ref ) => ( ref === previous ? id : ref ) ),
		} ) ),
	};
}

export function pendingGalleryEdit( entries: SessionEntry[] = [] ) {
	for ( let i = entries.length - 1; i >= 0; i-- ) {
		const entry = entries[ i ];
		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) return;
		if (
			isStudioCustomEntryOfType( entry, 'studio.chat_artifact' ) &&
			entry.data?.widgets?.some( ( widget ) => widget.widgetProps?.galleryTurn )
		)
			return;
		if (
			! isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ||
			! entry.data ||
			entry.data.source !== 'prompt'
		)
			continue;
		const { reply, attachments } = entry.data;
		if (
			reply &&
			attachments?.some(
				( file ) => file.kind === 'image' && file.id === gallerySourceId( reply.entryId )
			)
		)
			return reply.entryId;
		return;
	}
}

// A gallery has one stable order from every entry point. Edits of the same
// original follow creation order, even when a later edit uses an older version.
export function galleryHistory( items: TranscriptItem[] ) {
	const groups = new Map< string, GalleryImage[] >();
	const byId = new Map< string, GalleryImage[] >();
	function add( key: string, images: GalleryImage[] ) {
		if ( groups.has( key ) ) return;
		const parent = images.length === 1 ? images[ 0 ].parent : undefined;
		const family = parent && byId.get( parent );
		const origin = family && family.find( ( photo ) => photo.entryId === parent )?.origin;
		if ( family && typeof origin === 'number' ) {
			const entryId = key + '-0';
			const next = family.findIndex( ( photo ) => photo.origin === origin + 1 );
			family.splice( next < 0 ? family.length : next, 0, { ...images[ 0 ], entryId, origin } );
			byId.set( entryId, family );
			groups.set( key, family );
			return;
		}
		const group = images.map( ( image, origin ) => ( {
			...image,
			entryId: key + '-' + origin,
			origin,
		} ) );
		groups.set( key, group );
		for ( const image of group ) byId.set( image.entryId, group );
	}
	function visit( item: TranscriptItem ) {
		if ( item.kind === 'activity' ) return item.items.forEach( visit );
		if ( item.kind === 'user-text' && item.entryId && item.attachments ) {
			for ( const row of attachmentRows( item.attachments ) ) {
				if ( 'images' in row ) add( galleryId( item.entryId, row.index ), row.images );
			}
		}
		if ( item.kind === 'chat-artifact' ) {
			for ( const row of artifactRows( item.widgets ) ) {
				if ( 'images' in row ) add( galleryId( item.artifactId, row.index ), row.images );
			}
		}
	}
	items.forEach( visit );
	return groups;
}
export const GalleryHistoryContext = createContext< ReturnType< typeof galleryHistory > | null >(
	null
);
