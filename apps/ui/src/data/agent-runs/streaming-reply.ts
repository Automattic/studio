import { getStreamingFileCall } from '@studio/agent/protocol/tools';
import { __ } from '@wordpress/i18n';
import type { SessionEntry } from '@/data/core';

const WRITING_LABEL_DELAY_MS = 1000;

// The reply pi is still writing: one optimistic entry, rewritten as it grows.
export interface StreamingReply {
	entryId: string;
	timestamp: string;
	message?: unknown;
	writingSince?: number;
	frame?: number;
}

// Tool calls stream in with partial JSON arguments, so their rows wait for
// `message_end`; until then `writing` says what is on its way. The marker
// lives only in the cache: `message_end` and the post-run refetch replace the
// entry.
export function streamingReplyEntry( {
	entryId,
	timestamp,
	message,
	writingSince,
}: StreamingReply ): SessionEntry {
	const { content } = message as { content?: Array< { type?: string } > };
	return {
		type: 'message',
		id: entryId,
		parentId: null,
		timestamp,
		streaming: true,
		// Some models send the whole call at once: naming it then would only flash.
		writing:
			writingSince && Date.now() - writingSince >= WRITING_LABEL_DELAY_MS
				? describeWriting( message )
				: undefined,
		message: { ...( message as object ), content: content?.filter( ( b ) => b.type === 'text' ) },
	} as unknown as SessionEntry;
}

// What the file being written is for, in plain words: its row, which names it,
// appears once the call is complete.
function describeWriting( message: unknown ): string | undefined {
	const input = getStreamingFileCall( message )?.input;
	const path = input?.file_path ?? input?.path;
	// The path is complete once the text after it has started.
	if ( typeof path !== 'string' || ( ! input?.content && ! input?.edits ) ) return;
	if ( /\.css$/.test( path ) ) return __( 'Writing the styles' );
	if ( /(^|\/)theme\.json$/.test( path ) ) return __( 'Setting colors and fonts' );
	if ( /\/parts\/[^/]*header[^/]*\.html$/.test( path ) ) return __( 'Building the header' );
	if ( /\/parts\/[^/]*footer[^/]*\.html$/.test( path ) ) return __( 'Building the footer' );
	if ( /\/templates\/[^/]+\.html$/.test( path ) ) return __( 'Building the page layout' );
	return __( 'Writing a file' );
}

export function getWritingLabel( entries: SessionEntry[] ): string | undefined {
	return ( entries.at( -1 ) as { writing?: string } | undefined )?.writing;
}

export function isStreamingReply( entry: SessionEntry ): boolean {
	return ( entry as { streaming?: boolean } ).streaming === true;
}
