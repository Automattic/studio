import { existsSync } from 'node:fs';
import path from 'node:path';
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

// The active local site's DESIGN.md, when it has one.
export async function findActiveSiteDesign(
	site: SiteInfo | null | undefined
): Promise< string | undefined > {
	if ( ! site || site.remoteSite ) {
		return undefined;
	}
	const designPath = path.join( site.path, 'DESIGN.md' );
	return existsSync( designPath ) ? designPath : undefined;
}
