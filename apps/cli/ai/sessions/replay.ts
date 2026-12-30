import { getMessagePreview } from '@studio/agent/protocol/reply-reference';
// Rehydrate the terminal UI from a session's JSONL on resume. Walks
// `SessionEntry[]` and dispatches each entry to the live `ui.handleEvent()`
// path (for assistant messages) or directly to `ui.*` (for Studio's
// `custom` markers — site selections, progress, agent questions — which
// don't appear in pi's flat `buildSessionContext()` output).

import { getBranchOrigin } from '@studio/agent/protocol/branching';
import { __, sprintf } from '@wordpress/i18n';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { remoteSiteIdOf } from '@studio/agent/protocol/sessions/owner-site';
import { AiChatUI } from 'cli/ai/ui';
import type { ToolResultMessage } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export function replaySessionHistory( ui: AiChatUI, entries: SessionEntry[] ): void {
	ui.prepareForReplay();
	const branchOrigin = getBranchOrigin( entries );

	let isTurnOpen = false;
	let pendingResults: ToolResultMessage[] = [];
	const flushPendingResults = () => {
		if ( pendingResults.length === 0 ) return;
		ui.renderToolResults( pendingResults );
		pendingResults = [];
	};

	try {
		for ( const entry of entries ) {
			ui.setReplayTimestamp( entry.timestamp );
			if ( entry === branchOrigin ) {
				ui.showInfo( sprintf( __( 'Branched from chat %s' ), branchOrigin.data!.sessionId ) );
				continue;
			}

			if ( isStudioCustomEntryOfType( entry, 'studio.site_selected' ) ) {
				const data = entry.data;
				if ( data ) {
					ui.setActiveSite(
						{
							id: data.siteId,
							name: data.siteName,
							path: data.sitePath,
							// Placeholder — turn dispatch resolves the live state before each prompt.
							running: false,
							remoteSite: remoteSiteIdOf( data ),
							url: data.url,
						},
						{ announce: true, emitEvent: false }
					);
				}
				continue;
			}

			if ( isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) {
				const data = entry.data;
				if ( ! data || ( data.source !== 'prompt' && data.source !== 'steer' ) ) continue;
				if ( data.reply )
					ui.showInfo(
						sprintf(
							__( 'Replying to: %s' ),
							getMessagePreview( data.reply.excerpt ).slice( 0, 160 )
						)
					);
				flushPendingResults();
				if ( isTurnOpen && data.source === 'prompt' ) {
					ui.endAgentTurn();
				}
				if ( ! isTurnOpen || data.source === 'prompt' ) ui.beginAgentTurn();
				isTurnOpen = true;
				ui.addUserMessage( data.text );
				continue;
			}

			if ( isStudioCustomEntryOfType( entry, 'studio.tool_progress' ) ) {
				// Tool progress is ephemeral UI state (loader text) with no value
				// when rehydrating history: `finishReplay()` clears the loader at
				// the end anyway. Replaying it one entry at a time is the bottleneck
				// behind the "Resuming session…" hang on sessions that persisted
				// tens of thousands of progress ticks, so skip it during replay.
				// See https://github.com/Automattic/studio/issues/3865
				continue;
			}

			if ( isStudioCustomEntryOfType( entry, 'studio.agent_question' ) ) {
				if ( entry.data ) ui.showAgentQuestion( entry.data.question, entry.data.options );
				continue;
			}

			if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) {
				flushPendingResults();
				if ( isTurnOpen ) {
					ui.endAgentTurn();
					isTurnOpen = false;
				}
				continue;
			}

			if ( entry.type === 'message' ) {
				const message = entry.message;
				if ( message.role === 'assistant' ) {
					flushPendingResults();
					ui.handleEvent( { type: 'message_end', message } );
				} else if ( message.role === 'toolResult' ) {
					pendingResults.push( message );
				}
			}
		}
		flushPendingResults();
	} finally {
		if ( isTurnOpen ) {
			ui.endAgentTurn();
		}
		ui.finishReplay();
	}
}
