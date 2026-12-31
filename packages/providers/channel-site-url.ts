export function normalizeChannelSiteUrl( value?: string | null ): string | undefined {
	if ( ! value ) return;
	const address = value.trim();
	if ( ! /^https?:\/\/[^/\\@\s]+(?:\/|$)/i.test( address ) || /[?#\\]/.test( address ) ) return;
	return URL.parse( address )?.href.replace( /\/+$/, '' );
}
