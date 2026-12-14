import { z } from 'zod';
import { wpcomApi } from './wpcom-oauth';

const optionalText = z.string().nullish().catch( undefined );
const siteSchema = z.object( {
	ID: z.number().int().positive(),
	URL: optionalText,
	name: optionalText,
	icon: z.object( { img: optionalText, ico: optionalText } ).nullish().catch( undefined ),
	site_agent: z.boolean().nullish().catch( undefined ),
	site_agent_name: optionalText,
	site_agent_icon: optionalText,
} );
const responseSchema = z.object( { sites: z.array( z.unknown() ) } );

export type WpcomSite = {
	provider: 'wpcom';
	id: number;
	accountId: number;
	name: string;
	host: string;
	iconUrl?: string;
	agent?: { endpoint: string; name: string; iconUrl?: string };
};

export function wpcomSiteAgentEndpoint( siteId: number ) {
	return `${ wpcomApi }/wpcom/v2/sites/${ siteId }/ai/agent/site-agent`;
}

function webUrl( input?: string | null ) {
	try {
		const url = new URL( input ?? '' );
		if ( /^https?:$/.test( url.protocol ) && ! url.username && ! url.password ) return url;
	} catch {
		// Missing or malformed display metadata doesn't prevent access to the site agent.
	}
}

export function parseWpcomSites( value: unknown, accountId: number ): WpcomSite[] {
	const response = responseSchema.safeParse( value );
	if ( ! response.success ) throw new Error( 'WordPress.com returned an unexpected site list.' );
	return response.data.sites.flatMap( ( entry ) => {
		const result = siteSchema.safeParse( entry );
		if ( ! result.success ) return [];
		const site = result.data;
		const host = webUrl( site.URL )?.host ?? '';
		return [
			{
				provider: 'wpcom',
				accountId,
				id: site.ID,
				name: site.name?.trim() || host || `Site ${ site.ID }`,
				host,
				iconUrl: ( webUrl( site.icon?.img ) ?? webUrl( site.icon?.ico ) )?.href,
				agent: site.site_agent
					? {
							endpoint: wpcomSiteAgentEndpoint( site.ID ),
							name: site.site_agent_name?.trim() || 'Site agent',
							iconUrl: webUrl( site.site_agent_icon )?.href,
					  }
					: undefined,
			},
		];
	} );
}
