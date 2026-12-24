import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { isWpcomPreview } from '@studio/common/lib/snapshots';
import type { Connector, Snapshot } from '@/data/core';

// Where the preview link was opened or copied from.
export type PreviewLinkEntryPoint = 'share_menu' | 'publish_panel' | 'settings';

/**
 * Records the owner opening or copying a preview's link, which is how they share it before buying
 * a plan. `blog_id` joins it to WordPress.com's own preview events; a Jurassic Ninja preview has none.
 * The host adds the local site's `site_id`.
 */
export function trackPreviewLink(
	connector: Pick< Connector, 'trackEvent' >,
	snapshot: Snapshot,
	action: 'open' | 'copy',
	entryPoint: PreviewLinkEntryPoint
): void {
	void connector
		.trackEvent(
			TRACKS_EVENTS.PREVIEW_SITE_OPEN,
			{
				action,
				entry_point: entryPoint,
				...( isWpcomPreview( snapshot ) ? { blog_id: snapshot.atomicSiteId } : {} ),
			},
			snapshot.localSiteId
		)
		.catch( () => undefined );
}
