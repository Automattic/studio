import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteOrganization } from './types';

const organizationSchema = z.object( {
	organization: z.object( { name: z.string(), sites: z.array( z.string() ) } ).nullable(),
} );

const MISSING = [ 'outdated_agents_api', 'rest_ability_not_found', 'rest_no_route' ];
const FORBIDDEN = [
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
	if ( code && ( MISSING.includes( code ) || FORBIDDEN.includes( code ) ) ) return null;
	const result = organizationSchema.safeParse( output );
	if ( result.success ) return result.data.organization;
	throw organizationError();
}

export async function updateSiteOrganization(
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteOrganization | null > {
	const values =
		input.organization === 'null'
			? { organization: null }
			: {
					name: z.string().trim().min( 1 ).parse( input.name ),
					sites: z.array( z.string() ).parse( JSON.parse( input.sites ) ),
			  };
	const output = await runAbility( 'agents/update-organization', values );
	const result = organizationSchema.safeParse( output );
	if ( result.success ) return result.data.organization;
	throw organizationError( siteAbilityError( output ) );
}

function organizationError( code = '' ) {
	const message = MISSING.includes( code )
		? __( 'Update the site’s Agents API to create an organization here.' )
		: FORBIDDEN.includes( code )
		? __( 'Only an administrator of this site can change its organization.' )
		: __( 'The site didn’t complete the request.' );
	return new RemoteSiteError( message, 'site_organization' );
}
