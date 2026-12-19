import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { expect, it, vi } from 'vitest';
import { trackPreviewLink } from './preview-link-tracks';

const snapshot = {
	atomicSiteId: 123,
	localSiteId: 'site',
	date: 0,
	url: 'review.wpcomstaging.com',
};

it( "sends a WordPress.com preview's blog_id with the action and where it came from", () => {
	const trackEvent = vi.fn( async () => {} );
	trackPreviewLink( { trackEvent }, snapshot, 'copy', 'settings' );
	expect( trackEvent ).toHaveBeenCalledExactlyOnceWith(
		TRACKS_EVENTS.PREVIEW_SITE_OPEN,
		{
			action: 'copy',
			entry_point: 'settings',
			blog_id: 123,
		},
		snapshot.localSiteId
	);
} );

it( 'sends no blog_id for a Jurassic Ninja preview', () => {
	const trackEvent = vi.fn( async () => {} );
	trackPreviewLink( { trackEvent }, { ...snapshot, url: 'review.wp.build' }, 'open', 'share_menu' );
	expect( trackEvent ).toHaveBeenCalledExactlyOnceWith(
		TRACKS_EVENTS.PREVIEW_SITE_OPEN,
		{
			action: 'open',
			entry_point: 'share_menu',
		},
		snapshot.localSiteId
	);
} );

it( 'never rejects when recording fails', async () => {
	const trackEvent = vi.fn( async () => {
		throw new Error( 'offline' );
	} );
	expect( () =>
		trackPreviewLink( { trackEvent }, snapshot, 'open', 'publish_panel' )
	).not.toThrow();
	await Promise.resolve();
} );
