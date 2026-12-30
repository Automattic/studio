import type { SessionEntry } from '@earendil-works/pi-coding-agent';

// Also sent as `outcome` on `studio_code_turn_completed`.
export type TurnStatus = 'success' | 'error' | 'max_turns' | 'interrupted';

export interface AiSessionMetadata {
	archived?: boolean;
	skipConfirmations?: boolean;
	title?: string;
	unread?: boolean;
}

export interface ThreadAuthor {
	type: 'person' | 'bot';
	id: string;
	name?: string;
}

export interface ThreadOrigin {
	sessionId: string;
	entryId: string;
	author: ThreadAuthor;
	text: string;
}

export interface AiSessionSummary extends AiSessionMetadata {
	id: string;
	filePath: string;
	createdAt: string;
	updatedAt: string;
	firstPrompt?: string;
	assistantReplyPreview?: string;
	// Placement, hydrated from the config file by the apps. CLI session
	// summaries do not infer ownership from active-site history. Matching is by
	// ownerSiteId: a local site's id, or a remote site's `<provider>:<id>`.
	// ownerSitePath/ownerSiteName are kept for display and as a fallback for
	// placements written before siteId existed.
	ownerSiteId?: string;
	channelId?: string;
	isChannelMain?: boolean;
	threadOrigin?: ThreadOrigin;
	threadActivity?: {
		participants: ThreadAuthor[];
		replyCount: number;
		lastReply?: { author: ThreadAuthor; preview: string; createdAt: string };
	};
	ownerSitePath?: string;
	ownerSiteName?: string;
	// The most recently selected execution target during the session.
	selectedSiteName?: string;
	// The remote site that target is, as `<provider>:<id>`: the owner of a chat
	// without a remote placement, such as one the old per-chat Live switch moved there.
	selectedRemoteSiteId?: string;
	endReason?: 'error' | 'stopped';
	eventCount: number;
}

// A remote site a new chat works on directly: `id` is its `<provider>:<id>`.
export interface RemoteSessionSite {
	id: string;
	name: string;
	url: string;
	siteAgent?: SiteAgentSelection;
}

export interface SiteAgentSelection {
	agentId: string;
	model?: string;
}

export interface LoadedAiSession {
	summary: AiSessionSummary;
	entries: SessionEntry[];
}

// A chat's queued messages, kept with the chat so they outlive the window that queued them.
export interface ChatQueue {
	sessionId: string;
	pauseReason?: 'user' | 'stopped' | 'error';
	messages: Array< { id: string; prompt: string } >;
}
