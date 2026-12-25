import fs from 'node:fs/promises';
import path from 'node:path';
import {
	describeSiteAgents,
	SITE_AGENTS_PHP,
	siteAgentsSchema,
} from '@studio/providers/site-agent';
import { z } from 'zod';
import { readConfig } from '@studio/common/lib/config/store';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { getSiteBotId } from '@studio/common/sites/bots';
import { captureWpCli } from '@studio/common/sites/site-identity';
import { getSiteUrl } from '@studio/common/sites/site-url';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { SiteAgent } from '@studio/providers';

// The human-facing agents a running local site offers through Agents API.

const outputSchema = z.object( {
	agents: siteAgentsSchema,
	// Which messages the site's agents answer unless a chat there says otherwise.
	policy: z.record( z.string(), z.unknown() ).optional(),
	// Whether the site saves chats, without which its agents can't take part in one.
	savesChats: z.boolean().optional(),
} );
type SiteAgentsOutput = z.infer< typeof outputSchema >;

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
		`${ SITE_AGENTS_PHP }
$members = 'AgentsAPI\\Core\\Database\\Chat\\WP_Agent_Conversation_Member_Store';
$policy = is_callable( array( $members, 'site_policy' ) ) ? $members::site_policy() : array();
$store = apply_filters( 'wp_agent_conversation_store', null, array() );
$saves = is_a( $store, 'AgentsAPI\\Core\\Database\\Chat\\WP_Agent_Named_Conversation_Store' );
echo json_encode( array( 'agents' => $agents, 'policy' => (object) $policy, 'savesChats' => $saves ) );`,
	];
}

function parseOutput( stdout: string ): SiteAgentsOutput {
	return outputSchema.parse( parseJsonFromPhpOutput( stdout ) );
}

export function parseSiteAgents( stdout: string ) {
	return parseOutput( stdout ).agents;
}

// Kept for the chats on the site, so a message never waits for WP-CLI to list them.
const getSiteBotsPath = ( siteId: string ) =>
	path.join( getOrganizationDirectory(), 'site-bots', `${ siteId }.json` );

async function saveSiteBots( siteId: string, output: SiteAgentsOutput ) {
	const file = getSiteBotsPath( siteId );
	await fs.mkdir( path.dirname( file ), { recursive: true } );
	await fs.writeFile( file, JSON.stringify( output ) );
}

/** A bot that lives on a local site, where its memory stays, and takes part in the chats there. */
export interface LocalSiteBot {
	id: string;
	name: string;
	agentId: string;
	card: string;
	// The site has to save chats before the bot can answer in one.
	needsSavedChats: boolean;
	policy: Record< string, unknown >;
}

/** The bots that live on a local site, as the site last listed them. */
export async function readSiteBots( siteId: string ): Promise< LocalSiteBot[] > {
	try {
		const {
			agents,
			policy = {},
			savesChats,
		} = outputSchema.parse( JSON.parse( await fs.readFile( getSiteBotsPath( siteId ), 'utf8' ) ) );
		return agents.map( ( { id, name, card } ) => ( {
			id: getSiteBotId( siteId, id ),
			name,
			agentId: id,
			card,
			needsSavedChats: savesChats === false,
			policy,
		} ) );
	} catch {
		return [];
	}
}

/**
 * Has a local site save its chats, in its database. The setting is a file of the site's own, so it
 * goes along when the site is published.
 */
export async function saveChatsOnSite( siteId: string ): Promise< void > {
	const site = ( await readConfig() ).sites.find( ( { id } ) => id === siteId );
	if ( ! site ) {
		throw new Error( 'Site not found' );
	}
	const muPlugins = path.join( site.path, 'wp-content', 'mu-plugins' );
	await fs.mkdir( muPlugins, { recursive: true } );
	await fs.writeFile(
		path.join( muPlugins, 'save-bot-chats.php' ),
		`<?php
/**
 * Plugin Name: Save bot chats
 * Description: Keeps the chats with this site's bots in its database, so the bots can follow them. Added by WordPress Studio.
 */

defined( 'ABSPATH' ) || exit;

add_filter( 'agents_api_enable_default_conversation_store', static fn( $store ) => $store ? $store : 'table' );
`
	);
	const listed = JSON.parse( await fs.readFile( getSiteBotsPath( siteId ), 'utf8' ) );
	await fs.writeFile(
		getSiteBotsPath( siteId ),
		JSON.stringify( { ...listed, savesChats: true } )
	);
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
	const output = parseOutput( stdout );
	if ( isMultiplayerEnabled() ) {
		await saveSiteBots( site.id, output );
	}
	return describeSiteAgents( output.agents, new URL( url ).origin );
}
