import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { captureWpCli } from '@studio/common/sites/site-identity';
import { readSite } from '@studio/common/sites/site-path';
import { z } from 'zod';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

// What a site can do, as its WordPress and plugins register it with the Abilities API. A bot's tool
// policy can name any of them, as `plugin/ability`.

const siteAbilitySchema = z.object( {
	name: z.string(),
	label: z.string(),
	description: z.string(),
	category: z.string(),
	readonly: z.boolean(),
	// It only runs the bots themselves.
	internal: z.boolean(),
	// A JSON Schema, or an empty list for one that takes no input.
	input: z.unknown(),
} );
export type SiteAbility = z.infer< typeof siteAbilitySchema >;

/** What the apps show of one. */
export type ListedSiteAbility = Pick< SiteAbility, 'name' | 'label' | 'description' | 'category' >;

/** Prints the site's abilities. A WordPress without the Abilities API has none. */
export const SITE_ABILITIES_PHP = `$abilities = array();
foreach ( function_exists( 'wp_get_abilities' ) ? wp_get_abilities() : array() as $ability ) {
	$category = wp_get_ability_category( $ability->get_category() );
	$abilities[] = array(
		'name' => $ability->get_name(),
		'label' => $ability->get_label(),
		'description' => $ability->get_description(),
		'category' => $category ? $category->get_label() : $ability->get_category(),
		'readonly' => true === ( $ability->get_meta()['annotations']['readonly'] ?? null ),
		'internal' => true === ( $ability->get_meta()['datamachine_internal'] ?? null ) || 1 === preg_match( '#^(agents|wp-coding-agents)/#', $ability->get_name() ),
		'input' => $ability->get_input_schema(),
	);
}
echo json_encode( $abilities );`;

export const parseSiteAbilities = ( listed: unknown ): SiteAbility[] =>
	z.array( siteAbilitySchema ).parse( listed );

export async function readSiteAbilities(
	execute: ExecuteCliCommand,
	siteId: string
): Promise< ListedSiteAbility[] > {
	const site = await readSite( siteId );
	if ( ! site ) {
		return [];
	}
	const stdout = await captureWpCli( execute, site.path, [ 'eval', SITE_ABILITIES_PHP ] );
	return parseSiteAbilities( parseJsonFromPhpOutput( stdout ) ).map(
		( { name, label, description, category } ) => ( { name, label, description, category } )
	);
}
