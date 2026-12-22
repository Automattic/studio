import {
	describeSiteAgents,
	SITE_AGENTS_PHP,
	siteAgentsSchema,
} from '@studio/providers/site-agent';
import { z } from 'zod';
import { readConfig } from '@studio/common/lib/config/store';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { captureWpCli } from '@studio/common/sites/site-identity';
import { getSiteUrl } from '@studio/common/sites/site-url';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { SiteAgent } from '@studio/providers';

// The human-facing agents a running local site offers through Agents API.

const outputSchema = z.object( { agents: siteAgentsSchema } );

// WP-CLI arguments that print a site's agents. A pulled site's database can still hold the live
// site's address, so WordPress gets the local one, as Studio's server gives it.
export function siteAgentsCommand( siteUrl: string ): string[] {
	const url = siteUrl.replace( /[\\']/g, '\\$&' );
	const define = [ 'WP_HOME', 'WP_SITEURL' ]
		.map( ( name ) => `defined( '${ name }' ) || define( '${ name }', '${ url }' );` )
		.join( ' ' );
	return [
		`--exec=${ define }`,
		'eval',
		`${ SITE_AGENTS_PHP }\necho json_encode( array( 'agents' => $agents ) );`,
	];
}

export function parseSiteAgents( stdout: string ) {
	return outputSchema.parse( parseJsonFromPhpOutput( stdout ) ).agents;
}

export async function readSiteAgents(
	execute: ExecuteCliCommand,
	siteId: string
): Promise< SiteAgent[] > {
	const site = ( await readConfig() ).sites.find( ( { id } ) => id === siteId );
	if ( ! site ) {
		return [];
	}
	const url = getSiteUrl( site );
	const stdout = await captureWpCli( execute, site.path, siteAgentsCommand( url ) );
	return describeSiteAgents( parseSiteAgents( stdout ), new URL( url ).origin );
}
