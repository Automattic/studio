import { __ } from '@wordpress/i18n';

/**
 * A remote site's hostname, or an empty string when its address doesn't parse as a URL. Providers
 * don't all give one (a Space that was never published has none, and a connection to a deleted
 * site can be blank), so this never throws.
 */
export function getRemoteSiteHostname( url?: string | null ): string {
	const trimmed = url?.trim() ?? '';
	return URL.canParse( trimmed ) ? new URL( trimmed ).hostname : '';
}

/** A remote site's name, or its address when it has none. Never throws. */
export function getRemoteSiteName( site: { name?: string | null; url?: string | null } ): string {
	const name = site.name?.trim();
	if ( name ) return name;
	const url = site.url?.trim() ?? '';
	return getRemoteSiteHostname( url ) || url || __( 'WordPress site' );
}
