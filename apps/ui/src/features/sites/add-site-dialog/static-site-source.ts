export function isStaticSiteUrl( source: string ): boolean {
	return /^https?:\/\//i.test( source );
}

// The http(s) URL typed for a website import, or null when it isn't one.
export function parseStaticSiteUrl( value: string ): string | null {
	const trimmed = value.trim();
	if ( ! isStaticSiteUrl( trimmed ) ) return null;
	try {
		const url = new URL( trimmed );
		if ( ( url.protocol !== 'http:' && url.protocol !== 'https:' ) || ! url.hostname ) return null;
		return url.href;
	} catch {
		return null;
	}
}

// The site name a static source suggests: the folder's name, or the website's host.
export function getStaticSiteName( source: string ): string {
	if ( isStaticSiteUrl( source ) ) {
		try {
			return new URL( source ).hostname.replace( /^www\./i, '' );
		} catch {
			return source;
		}
	}
	return (
		source
			.replace( /[\\/]+$/, '' )
			.split( /[\\/]/ )
			.pop() || source
	);
}
