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
		return `"${ site.name }" (ID: ${ identifier }) at ${ site.url }, live on ${
			getProvider( provider ).label
		}`;
	}
	const design = designPath ? `, design system: ${ designPath }` : '';
	const email = emailPath ? `, email it sends: ${ emailPath } (one .eml file per message)` : '';
	return `"${ site.name }" at ${ site.path }${
		site.running ? ' (running)' : ' (stopped)'
	}${ design }${ email }`;
}
