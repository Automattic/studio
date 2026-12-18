import { __, _n, sprintf } from '@wordpress/i18n';
import type { AccountSite } from '@studio/common/lib/remote-sites';

const DAY_MS = 24 * 60 * 60 * 1000;

export function isPreviewExpired(
	preview: NonNullable< AccountSite[ 'preview' ] >,
	now = Date.now()
) {
	return preview.expired || ( preview.expiresAt !== undefined && preview.expiresAt <= now );
}

// When WordPress.com stops keeping a site that isn't launched yet, in words.
export function describePreviewExpiry(
	preview: NonNullable< AccountSite[ 'preview' ] >,
	{
		now = Date.now(),
		format = 'relative',
		locale,
	}: { now?: number; format?: 'relative' | 'date'; locale?: string } = {}
): string | undefined {
	if ( isPreviewExpired( preview, now ) ) {
		return __( 'Expired' );
	}
	if ( preview.expiresAt === undefined ) {
		return undefined;
	}
	if ( format === 'date' ) {
		return sprintf(
			/* translators: %s: the date a preview site expires */
			__( 'Expires %s' ),
			new Date( preview.expiresAt ).toLocaleDateString( locale, { month: 'short', day: 'numeric' } )
		);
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

// A site that isn't launched shows its pages to a visitor who comes with its share code only, and
// with WordPress.com's badge to launch it, which the app replaces.
export function withShareCode( url: string, shareUrl: string | undefined ): string {
	const code = shareUrl && new URL( shareUrl ).searchParams.get( 'share' );
	if ( ! code ) {
		return url;
	}
	const shared = new URL( url );
	shared.searchParams.set( 'share', code );
	shared.searchParams.set( 'hide_claim', '1' );
	return shared.href;
}
