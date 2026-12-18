import {
	getStudioChatImageDecodedBytes,
	isStudioChatImageMimeType,
} from '@studio/agent/protocol/chat-images';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';
import { gallerySourceId, replyImageId } from '@studio/agent/protocol/gallery-edit';
import {
	isStudioCustomEntryOfType,
	type StudioUserPromptData,
} from '@studio/agent/protocol/sessions/entry-types';
import type { SessionEntry } from './core';

export type ReplyImage = ComposerImageAttachment & { entryId?: string };

export { galleryId } from '@studio/agent/protocol/gallery-edit';

export const PHOTO_CAPTURE_PREFIX = 'photo-capture:';

export function imageEntry( entryId: string ) {
	return /^(.*):images:(\d+)-(\d+)$/.exec( entryId );
}

// Keep gallery positions based on visible attachments, even when a send
// contains a full-size reference and separate captures for individual notes.
export function imageReplyContent( { reply, attachments }: StudioUserPromptData ) {
	const id = reply?.entryId;
	if ( ! id || ! imageEntry( id ) ) return { attachments };
	const sourceId = gallerySourceId( id );
	const replyId = replyImageId( id );
	const previews = new Map< string, string >();
	let source: string | undefined;
	const visible = attachments?.filter( ( file ) => {
		if ( file.kind !== 'image' ) return true;
		if ( file.id === sourceId || file.id === replyId ) {
			source = file.previewDataUrl;
			return false;
		}
		if ( file.previewDataUrl && file.id?.startsWith( PHOTO_CAPTURE_PREFIX ) ) {
			previews.set( file.id, file.previewDataUrl );
			return false;
		}
		return true;
	} );
	return { attachments: visible, source, previews };
}

export function contextImage(
	entryId?: string,
	src?: string,
	name?: string | null,
	annotationCapture?: boolean
): ReplyImage | undefined {
	if ( ! src || ! name ) return;
	const header = /^data:([^;,]+);base64,/i.exec( src );
	if ( ! header || ! isStudioChatImageMimeType( header[ 1 ] ) ) return;
	const dataBase64 = src.slice( header[ 0 ].length );
	return {
		kind: 'image',
		entryId,
		id: entryId ? replyImageId( entryId ) : crypto.randomUUID(),
		name,
		mimeType: header[ 1 ],
		size: getStudioChatImageDecodedBytes( dataBase64 ),
		dataBase64,
		...( annotationCapture && { annotationCapture } ),
	};
}

export function findReplyImage( entryId: string, entries?: SessionEntry[] ) {
	const match = imageEntry( entryId );
	if ( ! match || ! entries ) return;
	const [ , source, start, index ] = match;
	for ( const entry of entries ) {
		if (
			! isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ||
			! entry.data ||
			( entry.data.inputId ?? entry.id ) !== source
		)
			continue;
		const file = imageReplyContent( entry.data ).attachments?.[ Number( start ) + Number( index ) ];
		if ( file?.kind === 'image' )
			return contextImage( entryId, file.previewDataUrl, file.name, file.annotationCapture );
	}
}
