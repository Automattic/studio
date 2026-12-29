import { getProvider, parseRemoteSite } from '@studio/providers';
import type { SiteInfo } from './types';

// The active site, as the turn context states it: which site the session is
// attached to, read every turn from Studio's site data.
export function formatActiveSite(
	site: SiteInfo,
	designPath?: string,
	emailPath?: string
): string {
	if ( site.remoteSite ) {
		const { provider, identifier } = parseRemoteSite( site.remoteSite );
		const status = site.unlaunchedPreview ? 'an unlaunched preview' : 'live';
		return `"${ site.name }" (ID: ${ identifier }) at ${ site.url }, ${ status } on ${
			getProvider( provider ).label
		}`;
	}
	const design = designPath ? `, design system: ${ designPath }` : '';
	const email = emailPath ? `, email it sends: ${ emailPath } (one .eml file per message)` : '';
	return `"${ site.name }" at ${ site.path }${
		site.running ? ` (running${ site.url ? ` at ${ site.url }` : '' })` : ' (stopped)'
	}${ design }${ email }`;
}
