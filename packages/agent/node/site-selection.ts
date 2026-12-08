import { existsSync } from 'node:fs';
import path from 'node:path';
import { getProvider, parseRemoteSite } from '@studio/providers';
import type { HeadlessSiteDetails } from './headless';
import type { SiteInfo } from './types';

// The active site, as the system prompt states it: which site the session is
// attached to, rebuilt every turn from Studio's site data.
export function formatActiveSite(
	site: SiteInfo,
	designPath?: string,
	emailPath?: string,
	headless?: HeadlessSiteDetails
): string {
	if ( site.remoteSite ) {
		const { provider, identifier } = parseRemoteSite( site.remoteSite );
		return `"${ site.name }" (ID: ${ identifier }) at ${ site.url } (${
			getProvider( provider ).label
		})`;
	}
	const design = designPath ? `, design system: ${ designPath }` : '';
	const email = emailPath ? `, email it sends: ${ emailPath } (one .eml file per message)` : '';
	return `"${ site.name }" at ${ site.path }${
		site.running ? ' (running)' : ' (stopped)'
	}${ design }${ email }${ headless ? `\n\n${ formatHeadless( headless ) }` : '' }`;
}

const FRAMEWORK_NAMES: Record< string, string > = {
	static: 'static HTML',
	astro: 'Astro',
	next: 'Next.js',
	custom: 'custom',
};

function formatHeadless( headless: HeadlessSiteDetails ): string {
	const framework = headless.framework ? FRAMEWORK_NAMES[ headless.framework ] : 'custom';
	const api =
		headless.api === 'graphql'
			? `GraphQL at ${ headless.graphqlUrl } (REST also at ${ headless.restBase })`
			: `REST at ${ headless.restBase }`;
	return [
		'Headless: yes. WordPress is the backend only; visitors see the frontend.',
		`- Frontend: ${ framework } project at ${ headless.frontendPath }, served at ${ headless.frontendUrl }`,
		`- WordPress: ${ headless.wordpressUrl }, content API: ${ api }`,
	].join( '\n' );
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
