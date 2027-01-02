import type { ThreadOrigin } from './types';
import type { GalleryUpdate } from '../gallery-edit';
import type { ReplyReference } from '@studio/agent/protocol/reply-reference';
// Studio metadata rides as `studio.*` `customType` entries on top of pi's
// `SessionEntry` schema. The renderer never imports pi at runtime — these
// types are only used at the type-check boundary (`import type` is erased).

import type { CustomEntry, SessionEntry } from '@earendil-works/pi-coding-agent';
import type { StudioChatArtifactData } from '@studio/agent/protocol/chat-artifacts';
import type { StudioChatImageAttachment } from '@studio/agent/protocol/chat-images';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';

export type StudioCustomEntryType =
	| 'studio.site_selected'
	| 'studio.channel_selected'
	| 'studio.tool_progress'
	| 'studio.checkpoint_saving'
	| 'studio.chat_artifact'
	| 'studio.agent_question'
	| 'studio.turn_closed'
	| 'studio.gallery_undone'
	| 'studio.session_context'
	| 'studio.user_prompt'
	| 'studio.message_edited'
	| 'studio.branch_origin'
	| 'studio.thread_origin'
	| 'studio.site_agent'
	| 'studio.bot_turn'
	| 'studio.app_bot_session';

export interface StudioSiteSelectedData {
	siteName: string;
	sitePath: string;
	// Local site id. Optional: events written before it existed carry only the
	// path, and consumers fall back to path resolution for those.
	siteId?: string;
	// A remote site, as `<provider>:<id>`. Read it with `remoteSiteIdOf`, which also
	// reads the WordPress.com sites older chats named with `remote` and `wpcomSiteId`.
	remoteSite?: string;
	url?: string;
	remote?: boolean;
	wpcomSiteId?: number;
}

interface StudioToolProgressData {
	message: string;
	toolCallId?: string;
}

interface StudioAgentQuestionData {
	question: string;
	options: Array< { label: string; description: string; image?: string } >;
	multiSelect?: boolean;
	selectedLabel?: string;
	// The question ended the turn: the user's next message answers it.
	endsTurn?: boolean;
	// Studio's confirmation card: `options` are approve then decline.
	confirmation?: { details: string[] };
}

type StudioTurnStatus = 'success' | 'error' | 'max_turns' | 'interrupted';

export interface StudioTurnClosedData {
	status: StudioTurnStatus;
	noBotAsked?: boolean;
	galleryImportFailed?: boolean;
	galleryUpdate?: GalleryUpdate & { siteId: string };
	// Raw error text for `status: 'error'` turns, so the transcript can
	// render an in-flow failure marker after reload. Absent on older entries.
	errorMessage?: string;
	// The provider that refused the key or sign-in, for the transcript to offer connecting it again.
	refusedBy?: string;
}

// `provider` marks an explicit user pin; the CLI's per-turn records carry
// only the model so a fallback run never rewrites the pin. `thinking` is the
// level the user picked for `model`.
export interface StudioSessionContextData {
	provider?: string;
	model: string;
	thinking?: ThinkingSetting;
}

// Lightweight attachment summaries persisted on a user-prompt entry so the
// conversation transcript can render chips. Neither the image bytes nor the
// file's disk path are persisted — only what the chip needs to display.
interface StudioChatImageAttachmentSummary extends StudioChatImageAttachment {
	kind: 'image';
	// `data:` URL for rendering a thumbnail in the transcript. Persisted so the
	// preview survives a session reload (the raw bytes are not kept elsewhere).
	previewDataUrl?: string;
}

interface StudioChatFileAttachmentSummary {
	kind: 'file';
	name: string;
	mimeType?: string;
	size?: number;
}

export type StudioChatAttachmentSummary =
	| StudioChatImageAttachmentSummary
	| StudioChatFileAttachmentSummary;

// `source` distinguishes a user-typed prompt from an `ask_user` answer the
// runtime forwarded to the model — the renderer only shows `'prompt'`.
export interface StudioUserPromptData {
	inputId?: string;
	reply?: ReplyReference;
	text: string;
	source: 'prompt' | 'ask_user' | 'steer';
	// The automation that sent it, when nobody typed it.
	automation?: { id: string; name: string };
	sitePath?: string;
	attachments?: StudioChatAttachmentSummary[];
	visualAnnotations?: StudioVisualAnnotationSummary[];
	// The checkpoint of the chat's local site saved as the prompt started, or why none could be.
	checkpoint?: { siteId: string; id: string };
	checkpointError?: string;
}

interface StudioMessageEditedData {
	originalEntryId: string;
}

// Who writes the replies that follow, in a chat with the organization's bots.
export interface StudioBotTurnData {
	// Absent for Studio's own agent.
	bot?: { id: string; name: string };
	// The chat in the organization's home, and its turn while that runs. A branch of this chat
	// carries the entry too, so it says whose it is.
	home?: {
		sessionId: string;
		chat: string;
		turn?: { agent: string; runId: string; claimToken: string };
	};
}

export interface StudioCustomEntryDataMap {
	'studio.site_selected': StudioSiteSelectedData;
	'studio.channel_selected': { channelId?: string; isChannelMain?: boolean };
	'studio.tool_progress': StudioToolProgressData;
	// While the turn saves a checkpoint of this site, its first when `first`. Only in the UI's
	// cache, never in a session file.
	'studio.checkpoint_saving': { siteId: string; first: boolean };
	'studio.chat_artifact': StudioChatArtifactData;
	'studio.agent_question': StudioAgentQuestionData;
	'studio.turn_closed': StudioTurnClosedData;
	'studio.gallery_undone': { id: string };
	'studio.session_context': StudioSessionContextData;
	'studio.user_prompt': StudioUserPromptData;
	'studio.message_edited': StudioMessageEditedData;
	'studio.branch_origin': { sessionId: string; entryId: string };
	'studio.thread_origin': ThreadOrigin;
	// The chat talks to this remote site's own agent, by its `<provider>:<id>`.
	'studio.site_agent': { siteId: string; agentId: string; model?: string };
	'studio.bot_turn': StudioBotTurnData;
	'studio.app_bot_session': { bot: string; chat: string; sessionId: string };
}

export type StudioCustomEntry< T extends StudioCustomEntryType = StudioCustomEntryType > = Omit<
	CustomEntry< StudioCustomEntryDataMap[ T ] >,
	'customType'
> & {
	customType: T;
};

export function isStudioCustomEntryOfType< T extends StudioCustomEntryType >(
	entry: SessionEntry,
	customType: T
): entry is StudioCustomEntry< T > {
	return entry.type === 'custom' && entry.customType === customType;
}
