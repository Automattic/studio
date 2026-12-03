import type { StudioChatAttachmentSummary } from '@studio/agent/protocol/sessions/entry-types';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
import { getSender } from '@/features/chats/session-view/conversation/transcript-items';
import type { TranscriptItem } from '@/features/chats/session-view/conversation/transcript-items';

export interface Joined {
	joinedAbove?: boolean;
	joinedBelow?: boolean;
}

export function joinedAttributes( { joinedAbove, joinedBelow }: Joined ) {
	return {
		'data-joined-above': joinedAbove || undefined,
		'data-joined-below': joinedBelow || undefined,
	};
}
export function isThumbnail( attachment?: StudioChatAttachmentSummary ) {
	return attachment?.kind === 'image' && Boolean( attachment.previewDataUrl );
}

export function hasElementReference( annotation?: StudioVisualAnnotationSummary ) {
	return Boolean(
		annotation?.tag || ( annotation?.elementLabel && ! annotation.imageIds?.length )
	);
}

export function canJoinBubbles(
	above: TranscriptItem | undefined,
	below: TranscriptItem | undefined
) {
	const isBubble = ( row: TranscriptItem | undefined ) =>
		row?.kind === 'user-text' ||
		row?.kind === 'assistant-text' ||
		row?.kind === 'agent-question-batch';
	if ( above?.kind === 'user-text' && below?.kind === 'user-text' ) {
		if ( ! above.text && isThumbnail( above.attachments?.at( -1 ) ) ) return false;
		const startsWithAttachments =
			below.text || ( ! below.reply && ! hasElementReference( below.annotation ) );
		return ! ( startsWithAttachments && isThumbnail( below.attachments?.[ 0 ] ) );
	}
	return isBubble( above ) && isBubble( below ) && getSender( above ) === getSender( below );
}
