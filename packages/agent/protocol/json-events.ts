import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { StudioChatArtifactData } from '@studio/agent/protocol/chat-artifacts';
import type { UiControlAction } from '@studio/agent/protocol/ui-control';

export type TurnCompletedStatus = 'success' | 'error' | 'paused' | 'max_turns';

interface AgentMessageJsonEvent {
	type: 'message';
	timestamp: string;
	message: AgentSessionEvent;
}

export type JsonEvent =
	| AgentMessageJsonEvent
	| {
			type: 'steer.result';
			timestamp: string;
			id: string;
			delivered: boolean;
			prompt?: import('./sessions/entry-types').StudioUserPromptData;
	  }
	| { type: 'info'; timestamp: string; message: string }
	| { type: 'error'; timestamp: string; message: string }
	| { type: 'chat.artifact'; timestamp: string; artifact: StudioChatArtifactData }
	| {
			type: 'question.asked';
			questionRequestId?: string;
			timestamp: string;
			questions: Array< {
				question: string;
				options: Array< { label: string; description: string; image?: string } >;
				multiSelect?: boolean;
				// Studio's confirmation card: `options` are approve then decline.
				confirmation?: { details: string[] };
			} >;
			// The questions end the turn: the user's next message answers them, so no run waits.
			endsTurn?: boolean;
	  }
	| { type: 'preview.reload'; timestamp: string }
	// The agent asks the app to do something in its UI; the app answers with the result.
	| { type: 'ui.request'; timestamp: string; requestId: string; action: UiControlAction }
	// The agent saved these settings in the config file: the app reads them again.
	| { type: 'settings.changed'; timestamp: string; keys: string[] }
	// A turn on a live site starts connecting to it, before the agent starts, and is connected.
	| { type: 'site.connecting'; timestamp: string; connecting: boolean }
	// The bots' WordPress is being set up, which the first message a site's bots can answer waits for.
	| { type: 'bots.preparing'; timestamp: string; preparing: boolean }
	// The turn saves a checkpoint of this site before the agent starts, its first when `first`.
	// Null once it's done.
	| {
			type: 'checkpoint.saving';
			timestamp: string;
			saving: { siteId: string; first: boolean } | null;
	  }
	// Who writes the replies that follow; Studio's own agent without `bot`.
	| { type: 'bot.turn'; timestamp: string; bot?: { id: string; name: string } }
	| { type: 'prompt.saved'; timestamp: string; inputId?: string }
	| { type: 'turn.started'; timestamp: string }
	| {
			type: 'turn.completed';
			turnId?: string;
			edits?: number;
			timestamp: string;
			sessionId: string;
			status: TurnCompletedStatus;
	  }
	// The message the user most likely sends next, for the composer to offer once the turn is over.
	| { type: 'prompt.suggested'; timestamp: string; text: string };
