import type { ProviderSites, SitesProviderId } from '@studio/providers';

export function getWebsiteThumbnailUrl( url: string ) {
	return `https://s0.wp.com/mshots/v1/${ encodeURIComponent( url ) }?w=320&h=200`;
}

export function getRemoteSiteScreenshot( site: ProviderSites[ SitesProviderId ] ) {
	// mShots receives the site's URL. Only send addresses known to be public.
	return 'isPressable' in site && site.visibility === 'public'
		? getWebsiteThumbnailUrl( site.url )
		: undefined;
}
