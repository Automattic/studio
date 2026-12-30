import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteOrganization } from './types';

const organizationSchema = z.object( {
	organization: z.object( { name: z.string(), sites: z.array( z.string() ) } ).nullable(),
} );

const UNAVAILABLE = [
	'outdated_agents_api',
	'rest_ability_not_found',
	'rest_no_route',
	'ability_invalid_permissions',
	'rest_ability_cannot_execute',
	'rest_forbidden',
	'permission_denied',
];

export async function getSiteOrganization(
	runAbility: RunAbility
): Promise< SiteOrganization | null > {
	const output = await runAbility( 'agents/get-organization', {} );
	const code = siteAbilityError( output );
	if ( code && UNAVAILABLE.includes( code ) ) return null;
	const result = organizationSchema.safeParse( output );
	if ( result.success ) return result.data.organization;
	throw new RemoteSiteError( __( 'The site didn’t complete the request.' ), 'site_organization' );
}
