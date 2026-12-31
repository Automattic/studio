import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { isChatHeld, readAutomations } from '@studio/common/sites/organization-bots';
import type { AgentRunManager } from '@studio/agent/node/run-manager';

const CHECK_EVERY = 30_000;
// How long until one that couldn't start or say it ran is tried again.
const RETRY_AFTER = 60 * 60_000;

/**
 * Runs the bots' automations when they're due, for as long as the app runs. Those missed while it
 * didn't run once now. The home makes sure that only one app runs each.
 */
export function runAutomationsWhenDue(
	{ listActiveAgentRuns }: Pick< AgentRunManager, 'listActiveAgentRuns' >,
	start: ( run: { sessionId: string; prompt: string; automation: string } ) => void
): () => void {
	const tried = new Map< string, { next: number; at: number } >();
	const check = async () => {
		if ( ! isMultiplayerEnabled() ) {
			return;
		}
		for ( const { id, chat, message, paused, next } of await readAutomations() ) {
			const before = tried.get( id );
			if (
				paused ||
				! next ||
				next * 1000 > Date.now() ||
				( before?.next === next && Date.now() - before.at < RETRY_AFTER ) ||
				// It waits until the chat is quiet.
				listActiveAgentRuns().some( ( { sessionId } ) => sessionId === chat ) ||
				( await isChatHeld( chat ) )
			) {
				continue;
			}
			tried.set( id, { next, at: Date.now() } );
			start( { sessionId: chat, prompt: message, automation: id } );
		}
	};
	const timer = setInterval(
		() => void check().catch( ( error ) => console.error( 'Failed to run automations:', error ) ),
		CHECK_EVERY
	);
	timer.unref();
	return () => clearInterval( timer );
}
