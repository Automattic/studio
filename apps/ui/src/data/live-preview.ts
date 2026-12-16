import { __, _n, sprintf } from '@wordpress/i18n';
import type { AccountSite } from '@studio/common/lib/remote-sites';

const DAY_MS = 24 * 60 * 60 * 1000;

// When WordPress.com stops keeping a site that isn't launched yet, in words.
export function describePreviewExpiry(
	preview: NonNullable< AccountSite[ 'preview' ] >,
	now = Date.now()
): string | undefined {
	if ( preview.expired || ( preview.expiresAt !== undefined && preview.expiresAt <= now ) ) {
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
