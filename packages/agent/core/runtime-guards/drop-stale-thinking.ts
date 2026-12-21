import type { Message } from '@earendil-works/pi-ai';

// How pi and the browser runtime open the message a compaction's summary
// stands in the history as.
const COMPACTION_SUMMARY_OPENING = 'The conversation history before this point was compacted';

function isCompactionSummary( message: Message ): boolean {
	return (
		message.role === 'user' &&
		typeof message.content !== 'string' &&
		message.content.some(
			( block ) => block.type === 'text' && block.text.startsWith( COMPACTION_SUMMARY_OPENING )
		)
	);
}

/**
 * Anthropic models sign each thinking block with the history before it, and
 * newer ones refuse a request whose history changed under a signed block: a
 * compaction summary replaced it, or an earlier message was rewritten (such
 * as a stale image swapped for a placeholder). Drop the thinking of every
 * turn that came before such a change, keeping its text and tool calls.
 * Leaving out the oldest thinking is allowed; a block kept after a dropped
 * one would not be, so everything before the last change goes.
 *
 * `original` is the context before other guards rewrote it, to tell which
 * messages they changed.
 */
export function dropStaleThinking< T extends { messages: Message[] } >(
	ctx: T,
	original: readonly Message[] = ctx.messages
): T {
	let lastRewritten = -1;
	let summaryTime = -Infinity;
	ctx.messages.forEach( ( message, index ) => {
		if ( message !== original[ index ] ) {
			lastRewritten = index;
		}
		if ( isCompactionSummary( message ) ) {
			summaryTime = Math.max( summaryTime, message.timestamp );
		}
	} );
	if ( lastRewritten < 0 && summaryTime === -Infinity ) {
		return ctx;
	}

	let changed = false;
	const messages = ctx.messages.map( ( message, index ) => {
		if (
			message.role !== 'assistant' ||
			( index >= lastRewritten && message.timestamp >= summaryTime )
		) {
			return message;
		}
		const content = message.content.filter( ( block ) => block.type !== 'thinking' );
		// A turn of thinking alone would be left empty, which the API refuses.
		if ( content.length === message.content.length || ! content.length ) {
			return message;
		}
		changed = true;
		return { ...message, content };
	} );
	return changed ? { ...ctx, messages } : ctx;
}
