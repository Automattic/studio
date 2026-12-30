import { findSiteByFolder, findSiteById } from 'cli/lib/cli-config/sites';
import { disconnectFromDaemon } from 'cli/lib/daemon-client';
import { isSiteRunning } from 'cli/lib/site-utils';
import type { SiteInfo } from '@studio/agent/node';

export async function refreshActiveSite( site: SiteInfo | null | undefined ) {
	if ( ! site || site.remoteSite ) {
		return;
	}

	try {
		// Resolve by id so a reused folder doesn't redirect the turn. Older events only carry the path.
		const siteData = site.id ? await findSiteById( site.id ) : await findSiteByFolder( site.path );
		if ( siteData ) {
			site.id = siteData.id;
			site.name = siteData.name;
			site.path = siteData.path;
			site.running = await isSiteRunning( siteData.id );
		} else {
			site.running = false;
		}
		return siteData;
	} finally {
		// isSiteRunning leaves a DaemonBus socket open, which keeps headless runs alive.
		await disconnectFromDaemon();
	}
}
