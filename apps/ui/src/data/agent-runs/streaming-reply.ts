import {
	getFileWriteProgressLabel,
	getStreamingFileWrite,
} from '@studio/agent/protocol/file-write-progress';
import type { SessionEntry } from '@/data/core';

const FILE_WRITE_PROGRESS_ENTRY_ID = 'file-write-progress';

// The reply pi is still writing: one optimistic entry, rewritten as it grows.
export interface StreamingReply {
	entryId: string;
	timestamp: string;
	message?: unknown;
	frame?: number;
}

// Tool calls stream in with partial JSON arguments, so their rows wait for
// `message_end`; a file being written shows as progress until then. The marker
// lives only in the cache: `message_end` and the post-run refetch replace the entry.
export function streamingReplyEntry( {
	entryId,
	timestamp,
	message,
}: StreamingReply ): SessionEntry {
	const { content } = message as { content?: Array< { type?: string } > };
	return {
		type: 'message',
		id: entryId,
		parentId: null,
		timestamp,
		streaming: true,
		message: { ...( message as object ), content: content?.filter( ( b ) => b.type === 'text' ) },
	} as unknown as SessionEntry;
}

export function isStreamingReply( entry: SessionEntry ): boolean {
	return ( entry as { streaming?: boolean } ).streaming === true;
}

export function withoutFileWriteProgress( entries: SessionEntry[] ): SessionEntry[] {
	return entries.some( ( entry ) => entry.id === FILE_WRITE_PROGRESS_ENTRY_ID )
		? entries.filter( ( entry ) => entry.id !== FILE_WRITE_PROGRESS_ENTRY_ID )
		: entries;
}

// The file the reply is writing, as the progress the turn shows: a long file
// takes the model a minute or more, with nothing else to show for it.
export function fileWriteProgressEntry( reply: StreamingReply ): SessionEntry | null {
	const write = getStreamingFileWrite( reply.message );
	return write
		? ( {
				type: 'custom',
				id: FILE_WRITE_PROGRESS_ENTRY_ID,
				parentId: null,
				timestamp: reply.timestamp,
				customType: 'studio.tool_progress',
				data: { message: getFileWriteProgressLabel( write ), toolCallId: write.toolCallId },
		  } as SessionEntry )
		: null;
}
