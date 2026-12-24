import { getPreviewBlogId } from '@studio/common/lib/snapshots';
import { __, _n, sprintf } from '@wordpress/i18n';
import { getSnapshotHostname } from './snapshot-url';
import type { Connector } from './core';
import type { AccountSite } from '@studio/common/lib/remote-sites';

export const PREVIEW_EXPIRATION_URL =
	'https://wordpress.studio/docs/preview-sites/#preview-expiration';

const DAY_MS = 24 * 60 * 60 * 1000;

export async function deleteLivePreview( connector: Connector, siteId: string, site: AccountSite ) {
	if ( ! site.preview ) throw new Error( __( 'This site is no longer a preview.' ) );
	if ( ! connector.capabilities.localMachine && connector.removeLiveSite ) {
		await connector.removeLiveSite( siteId );
		return;
	}

	// Listing syncs cloud previews into the CLI's records. Its delete command takes a hostname.
	const snapshots = await connector.getSnapshots();
	const snapshot = snapshots.find( ( item ) => getPreviewBlogId( item ) === site.id );
	if ( ! snapshot ) throw new Error( __( 'Couldn’t find this preview on WordPress.com.' ) );
	await connector.deleteSnapshot( getSnapshotHostname( snapshot ) );
	// WordPress.com can still list the preview while it finishes deleting it.
	await connector.removeRemoteSite( 'wpcom', site.id );
}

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

// WordPress.com needs both flags to omit the admin bar and Atomic proxy badge.
export function getWpcomFrameUrl( url: string, shareUrl?: string ): string {
	const frame = new URL( url );
	frame.searchParams.set( 'iframe', 'true' );
	frame.searchParams.set( 'preview', 'true' );
	const code = shareUrl && new URL( shareUrl ).searchParams.get( 'share' );
	if ( code ) {
		frame.searchParams.set( 'share', code );
		frame.searchParams.set( 'hide_claim', '1' );
	}
	return frame.href;
}

// A redirect or a history entry can carry the embedded view's parameters to another page.
export function getWpcomPageUrl( url: string, shareUrl?: string ): string {
	const page = new URL( url );
	const params = page.searchParams;
	if ( params.get( 'iframe' ) === 'true' && params.get( 'preview' ) === 'true' ) {
		params.delete( 'iframe' );
		params.delete( 'preview' );
	}
	const code = shareUrl && new URL( shareUrl ).searchParams.get( 'share' );
	if ( code && params.get( 'share' ) === code ) {
		params.delete( 'share' );
		params.delete( 'hide_claim' );
	}
	return page.href;
}
