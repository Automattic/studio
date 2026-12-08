import type { TracksSyncType } from '@studio/common/lib/record-tracks-event';
import type { SitesProviderId } from '@studio/providers';

// Kept free of Node imports so the renderers can share these helpers with the
// main process and the `studio ui` server.

/**
 * The `sync_type` Tracks prop for a push/pull: which kind of live site the sync
 * exchanged data with. Pass `undefined` when the connected site isn't known at
 * emit time — a deep-link connection whose site lookup missed builds a
 * placeholder with `isPressable` hardcoded false, and reporting that as `wpcom`
 * would invent a value we never actually observed.
 */
export function getSyncType(
	site: object | undefined,
	provider: SitesProviderId = 'wpcom'
): TracksSyncType {
	if ( ! site ) {
		return 'unknown';
	}
	return 'isPressable' in site && site.isPressable ? 'pressable' : provider;
}

/**
 * The `blog_id` Tracks prop for a sync: the connected site's WordPress.com site ID. Only a site on
 * WordPress.com has one; a Pressable site, another provider's site, or an unknown one sends none.
 */
export function getSyncBlogId(
	site: object | undefined,
	provider: SitesProviderId = 'wpcom'
): number | undefined {
	if ( ! site || getSyncType( site, provider ) !== 'wpcom' || ! ( 'id' in site ) ) {
		return undefined;
	}
	const id = Number( site.id );
	return Number.isSafeInteger( id ) && id > 0 ? id : undefined;
}

/**
 * The connected-site props shared by the sync events: `sync_type`, and `blog_id` when the site is on
 * WordPress.com.
 */
export function getSyncSiteTracksProps(
	site: object | undefined,
	provider: SitesProviderId = 'wpcom'
): { sync_type: TracksSyncType; blog_id?: number } {
	const blogId = getSyncBlogId( site, provider );
	return {
		sync_type: getSyncType( site, provider ),
		...( blogId === undefined ? {} : { blog_id: blogId } ),
	};
}
