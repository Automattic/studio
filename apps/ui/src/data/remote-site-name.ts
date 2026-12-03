import { __ } from '@wordpress/i18n';

/**
 * A remote site's name, or its address when it has none. Providers don't all
 * give an address that parses as a URL (a Space that was never published has
 * none), so this never throws.
 */
export function getRemoteSiteName( site: { name?: string | null; url?: string | null } ): string {
	const name = site.name?.trim();
	if ( name ) return name;
	const url = site.url?.trim() ?? '';
	try {
		return new URL( url ).hostname || url;
	} catch {
		return url || __( 'WordPress site' );
	}
}
