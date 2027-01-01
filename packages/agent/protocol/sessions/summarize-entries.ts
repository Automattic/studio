import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { remoteSiteIdOf } from '@studio/agent/protocol/sessions/owner-site';
import { getThreadMessage } from './thread';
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

export function isPiHeader( value: unknown ): value is PiSessionHeader {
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
// timestamp.
export async function summarizeAiSessionEntries(
	filePath: string,
	fileEntries:
		| Iterable< SessionEntry | PiSessionHeader >
		| AsyncIterable< SessionEntry | PiSessionHeader >,
	getFallbackTimestamp: () => Promise< string >
): Promise< AiSessionSummary | undefined > {
	let isEmpty = true;
	let header: PiSessionHeader | undefined;
	let lastEntryTimestamp: string | undefined;
	let firstPrompt: string | undefined;
	let assistantReplyPreview: string | undefined;
	let channelId: string | undefined;
	let isChannelMain = false;
	let selectedSiteName: string | undefined;
	let selectedRemoteSiteId: string | undefined;
	let endReason: 'error' | 'stopped' | undefined;
	let entryCount = 0;
	let threadOrigin: AiSessionSummary[ 'threadOrigin' ];
	let isBranch = false;
	let bot: { id: string; name: string } | undefined;
	const participants = new Map<
		string,
		NonNullable< AiSessionSummary[ 'threadOrigin' ] >[ 'author' ]
	>();
	let replyCount = 0;
	let lastReply: NonNullable< AiSessionSummary[ 'threadActivity' ] >[ 'lastReply' ];

	for await ( const entry of fileEntries ) {
		isEmpty = false;
		if ( isPiHeader( entry ) ) {
			header ??= entry;
			continue;
		}
		entryCount += 1;
		const ts = entry.timestamp;
		if ( typeof ts === 'string' ) lastEntryTimestamp = ts;

		if ( isStudioCustomEntryOfType( entry, 'studio.branch_origin' ) ) isBranch = true;
		if ( isStudioCustomEntryOfType( entry, 'studio.thread_origin' ) ) threadOrigin ??= entry.data;
		if ( threadOrigin ) {
			if ( isStudioCustomEntryOfType( entry, 'studio.bot_turn' ) ) bot = entry.data?.bot;
			const message = getThreadMessage( entry, bot );
			if ( message ) {
				const { author, text } = message;
				participants.set( `${ author.type }:${ author.id }`, author );
				replyCount++;
				lastReply = {
					author,
					preview: text
						.replace( /\s+/g, ' ' )
						.trim()
						.slice( 0, ASSISTANT_REPLY_PREVIEW_MAX_LENGTH ),
					createdAt: ts,
				};
			}
		}

		const replyPreview = getAssistantReplyPreview( entry );
		if ( replyPreview ) {
			assistantReplyPreview = replyPreview;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.channel_selected' ) ) {
			channelId = entry.data?.channelId;
			isChannelMain = entry.data?.isChannelMain === true;
			continue;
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

	const sessionId = header?.id ?? '';
	const createdAt = header?.timestamp;
	const updatedAt = lastEntryTimestamp ?? createdAt;
	const fallbackTimestamp = createdAt && updatedAt ? createdAt : await getFallbackTimestamp();

	return {
		id: sessionId,
		filePath,
		createdAt: createdAt ?? fallbackTimestamp,
		updatedAt: updatedAt ?? fallbackTimestamp,
		firstPrompt,
		assistantReplyPreview,
		...( threadOrigin &&
			! isBranch && {
				threadOrigin,
				threadActivity: { participants: [ ...participants.values() ], replyCount, lastReply },
			} ),
		...( channelId && { channelId } ),
		...( isChannelMain && { isChannelMain } ),
		ownerSiteId: undefined,
		ownerSitePath: undefined,
		ownerSiteName: undefined,
		selectedSiteName,
		selectedRemoteSiteId,
		endReason,
		eventCount: entryCount,
	};
}
