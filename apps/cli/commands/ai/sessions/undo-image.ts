import { undoGalleryEdit } from '@studio/agent/node';
import { appendStudioEntry, loadAiSession } from '@studio/agent/node/sessions/store';
import { pendingGalleryChange } from '@studio/agent/protocol/gallery-edit';
import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { cliAgentHost as host } from 'cli/ai/host';
import { findSiteById } from 'cli/lib/cli-config/sites';

export async function undoSessionImage( sessionId: string, id: string ): Promise< boolean > {
	const root = getSessionsDirectory();
	const { entries, summary } = await loadAiSession( root, sessionId );
	if ( summary.id !== sessionId ) return false;
	const saved = pendingGalleryChange( entries, id );
	if ( ! saved ) return false;

	// The user may have switched sites in this chat since the edit.
	const remote = saved.siteId.includes( ':' );
	const liveSite = remote ? await host.openLiveSite?.( saved.siteId ) : undefined;
	try {
		const path = remote ? liveSite?.path : ( await findSiteById( saved.siteId ) )?.path;
		if ( ! path || ! ( await undoGalleryEdit( { host, liveSite }, path, saved.change ) ) )
			return false;
		await appendStudioEntry( root, sessionId, 'studio.gallery_undone', { id } );
		return true;
	} finally {
		await liveSite?.close();
	}
}
