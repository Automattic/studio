import type { ConfigSite } from '@studio/common/lib/config/schema';

type SiteAddress = Pick< ConfigSite, 'url' | 'customDomain' | 'enableHttps' | 'port' >;

export function getSiteUrl( site: SiteAddress ): string {
	if ( site.url ) {
		return site.url;
	}

	if ( site.customDomain ) {
		const protocol = site.enableHttps ? 'https' : 'http';
		return `${ protocol }://${ site.customDomain }`;
	}

	return `http://localhost:${ site.port }`;
}
