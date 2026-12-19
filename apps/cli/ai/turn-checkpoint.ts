import { listCheckpoints, saveCheckpoint } from 'cli/lib/checkpoints';
import type { AiOutputAdapter } from 'cli/ai/output-adapter';
import type { ConfigSite } from '@studio/common/lib/config/schema';

/**
 * Saves the checkpoint a turn starts with, telling the UI while it saves, so a slow save can say
 * why the turn waits. Returns the checkpoint, or why none was saved.
 */
export async function saveTurnCheckpoint(
	site: ConfigSite,
	prompt: string,
	ui: AiOutputAdapter
): Promise< { checkpoint?: { siteId: string; id: string }; error?: string } > {
	const first = ( await listCheckpoints( site.id ) ).length === 0;
	ui.setSavingCheckpoint( { siteId: site.id, first } );
	// The save holds the process until it ends, so the event leaves first.
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	try {
		const saved = await saveCheckpoint( site, { kind: 'prompt', prompt } );
		return { checkpoint: { siteId: site.id, id: saved.id } };
	} catch ( error ) {
		return { error: error instanceof Error ? error.message : String( error ) };
	} finally {
		ui.setSavingCheckpoint( null );
	}
}
