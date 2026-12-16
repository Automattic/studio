import type { Message } from '@earendil-works/pi-ai';

/**
 * Placeholder text inserted where an image block used to live. Kept short so
 * it doesn't itself bloat the context.
 */
export const STALE_IMAGE_PLACEHOLDER_TEXT = '[image removed from older turn to save context]';

/** Keeps requests well under the wpcom AI proxy's body limit, enforced with an empty 400. */
const MAX_IMAGE_HISTORY_BYTES = 6 * 1024 * 1024;

/**
 * Replace older images with a placeholder once the image history exceeds
 * `maxBytes`, always keeping the newest image. Dropping only the oldest keeps
 * earlier messages identical between requests, so the prompt cache survives.
 */
export function stripStaleImagesFromContext< T extends { messages: Message[] } >(
	ctx: T,
	maxBytes = MAX_IMAGE_HISTORY_BYTES
): T {
	const messages = [ ...ctx.messages ];
	let keptBytes = 0;
	let full = false;
	let changed = false;
	for ( let index = messages.length - 1; index >= 0; index-- ) {
		const message = messages[ index ];
		if (
			( message.role !== 'user' && message.role !== 'toolResult' ) ||
			typeof message.content === 'string'
		) {
			continue;
		}
		const content = [ ...message.content ];
		let stripped = false;
		for ( let blockIndex = content.length - 1; blockIndex >= 0; blockIndex-- ) {
			const block = content[ blockIndex ];
			if ( block.type !== 'image' ) {
				continue;
			}
			full ||= keptBytes > 0 && keptBytes + block.data.length > maxBytes;
			if ( full ) {
				content[ blockIndex ] = { type: 'text', text: STALE_IMAGE_PLACEHOLDER_TEXT };
				stripped = true;
			} else {
				keptBytes += block.data.length;
			}
		}
		if ( stripped ) {
			messages[ index ] = { ...message, content } as Message;
			changed = true;
		}
	}
	return changed ? { ...ctx, messages } : ctx;
}
