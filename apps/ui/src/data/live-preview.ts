import { __, _n, sprintf } from '@wordpress/i18n';
import type { SiteDetails } from '@/data/core';

const DAY_MS = 24 * 60 * 60 * 1000;

// When WordPress.com stops keeping a site that isn't launched yet, in words.
export function describePreviewExpiry(
	preview: NonNullable< SiteDetails[ 'livePreview' ] >,
	now = Date.now()
): string | undefined {
	if ( preview.expired ) {
		return __( 'Expired' );
	}
	if ( preview.expiresAt === undefined ) {
		return undefined;
	}
	const days = Math.floor( ( preview.expiresAt - now ) / DAY_MS );
	return days < 1
		? __( 'Expires today' )
		: sprintf(
				/* translators: %d: number of days. */
				_n( 'Expires in %d day', 'Expires in %d days', days ),
				days
		  );
}
