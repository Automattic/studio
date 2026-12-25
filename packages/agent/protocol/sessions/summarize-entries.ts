import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { remoteSiteIdOf } from '@studio/agent/protocol/sessions/owner-site';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';

export interface PiSessionHeader {
	type: 'session';
	id: string;
	timestamp: string;
}

interface PiAssistantContentBlock {
	type: string;
	text?: unknown;
}

interface PiAssistantMessageLike {
	role?: unknown;
	content?: unknown;
}

const ASSISTANT_REPLY_PREVIEW_MAX_LENGTH = 180;

function isPiHeader( value: unknown ): value is PiSessionHeader {
	return (
		!! value &&
		typeof value === 'object' &&
		( value as { type?: unknown } ).type === 'session' &&
		typeof ( value as { id?: unknown } ).id === 'string' &&
		typeof ( value as { timestamp?: unknown } ).timestamp === 'string'
	);
}

function getAssistantReplyPreview( entry: SessionEntry ): string | undefined {
	if ( entry.type !== 'message' ) {
		return undefined;
	}

	const message = ( entry as { message?: unknown } ).message as PiAssistantMessageLike | undefined;
	if ( ! message || message.role !== 'assistant' || ! Array.isArray( message.content ) ) {
		return undefined;
	}

	const text = message.content
		.filter(
			( block ): block is PiAssistantContentBlock =>
				!! block &&
				typeof block === 'object' &&
				( block as PiAssistantContentBlock ).type === 'text' &&
				typeof ( block as PiAssistantContentBlock ).text === 'string'
		)
		.map( ( block ) => block.text as string )
		.join( ' ' )
		.replace( /\s+/g, ' ' )
		.trim();

	if ( ! text ) {
		return undefined;
	}

	if ( text.length <= ASSISTANT_REPLY_PREVIEW_MAX_LENGTH ) {
		return text;
	}

	return `${ text.slice( 0, ASSISTANT_REPLY_PREVIEW_MAX_LENGTH ).trimEnd() }...`;
}

// The summary of a session from its entries, read in one pass so a caller can
// stream them. `getFallbackTimestamp` dates a session whose entries carry no
// timestamp. For an append, pass the previous raw summary and just the new
// entries from the same session.
export async function summarizeAiSessionEntries(
	filePath: string,
	fileEntries:
		| Iterable< SessionEntry | PiSessionHeader >
		| AsyncIterable< SessionEntry | PiSessionHeader >,
	getFallbackTimestamp: () => Promise< string >,
	previous?: AiSessionSummary
): Promise< AiSessionSummary | undefined > {
	let isEmpty = ! previous;
	let header: PiSessionHeader | undefined;
	let lastEntryTimestamp = previous?.updatedAt;
	let firstPrompt = previous?.firstPrompt;
	let assistantReplyPreview = previous?.assistantReplyPreview;
	let selectedSiteName = previous?.selectedSiteName;
	let selectedRemoteSiteId = previous?.selectedRemoteSiteId;
	let endReason = previous?.endReason;
	let entryCount = previous?.eventCount ?? 0;

	for await ( const entry of fileEntries ) {
		isEmpty = false;
		if ( isPiHeader( entry ) ) {
			header ??= entry;
			continue;
		}
		entryCount += 1;
		const ts = entry.timestamp;
		if ( typeof ts === 'string' ) lastEntryTimestamp = ts;

		const replyPreview = getAssistantReplyPreview( entry );
		if ( replyPreview ) {
			assistantReplyPreview = replyPreview;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.site_selected' ) ) {
			const data = entry.data;
			if ( ! data ) continue;
			selectedSiteName = data.siteName;
			selectedRemoteSiteId = remoteSiteIdOf( data );
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) {
			const data = entry.data;
			if ( data && data.source === 'prompt' && ! firstPrompt ) {
				firstPrompt = data.text;
			}
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) {
			const status = entry.data?.status;
			if ( status === 'error' ) endReason = 'error';
			else if ( status === 'interrupted' ) endReason = 'stopped';
			continue;
		}
	}

	if ( isEmpty ) return undefined;

	const sessionId = header?.id ?? previous?.id ?? '';
	const createdAt = header?.timestamp ?? previous?.createdAt;
	const updatedAt = lastEntryTimestamp ?? createdAt;
	const fallbackTimestamp = createdAt && updatedAt ? createdAt : await getFallbackTimestamp();

	return {
		id: sessionId,
		filePath,
		createdAt: createdAt ?? fallbackTimestamp,
		updatedAt: updatedAt ?? fallbackTimestamp,
		firstPrompt,
		assistantReplyPreview,
		ownerSiteId: undefined,
		ownerSitePath: undefined,
		ownerSiteName: undefined,
		selectedSiteName,
		selectedRemoteSiteId,
		endReason,
		eventCount: entryCount,
	};
}
