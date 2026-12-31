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
import {
	botFileSchema,
	replaceFile,
	type OrganizationBot,
} from '@studio/common/sites/organization-bots';
import { captureWpCli } from '@studio/common/sites/site-identity';
import { getSiteUrl } from '@studio/common/sites/site-url';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { SiteAgent } from '@studio/providers';

// The human-facing agents a running local site offers through Agents API.

const siteBotToolSchema = z.object( {
	name: z.string(),
	ability: z.string().optional(),
	label: z.string(),
	description: z.string(),
	parameters: z.record( z.string(), z.unknown() ),
	readonly: z.boolean(),
} );

const outputSchema = z.object( {
	agents: siteAgentsSchema,
	// Which messages the site's agents answer unless a chat there says otherwise.
	policy: z.record( z.string(), z.unknown() ).optional(),
	// The agents without a runtime of their own, by slug. WordPress Studio runs these.
	unrun: z
		.record(
			z.string(),
			z.object( {
				provider: z.string().optional(),
				model: z.string(),
				files: z.array( botFileSchema ),
				// What its site lets it use, and the tools it has there.
				toolPolicy: z.unknown().optional(),
				tools: z.array( siteBotToolSchema ).optional(),
			} )
		)
		.optional(),
} );
type SiteAgentsOutput = z.infer< typeof outputSchema >;

// Collects the agents no runtime has claimed in `$unrun`, with what WordPress knows of each: the
// memory files Data Machine keeps, or the instructions its plugin registered. Content comes along
// only for what isn't in a file.
const UNRUN_AGENTS_PHP = `$unrun = array();
$own_loop = array( 'AgentsAPI\\AI\\Connectors\\WP_Agent_Default_Chat_Handler', 'execute' );
$memory = function_exists( 'wp_has_ability' ) && wp_has_ability( 'datamachine/list-injectable-memory-files' ) ? wp_get_ability( 'datamachine/list-injectable-memory-files' ) : null;
$tool_list = function_exists( 'wp_has_ability' ) && wp_has_ability( 'datamachine/list-agent-tools' ) ? wp_get_ability( 'datamachine/list-agent-tools' ) : null;
foreach ( $agents as $item ) {
	if ( $own_loop !== apply_filters( 'wp_agent_chat_handler', null, array( 'agent' => $item['id'], 'message' => '' ) ) ) {
		continue;
	}
	$known = $memory ? $memory->execute( array( 'agent_slug' => $item['id'], 'include_content' => true ) ) : null;
	$files = array();
	$model = array();
	if ( is_array( $known ) ) {
		$model = $known['agent']['model'] ?? array();
		foreach ( $known['files'] as $file ) {
			$file = array_intersect_key( $file, array_flip( array( 'filename', 'layer', 'path', 'content' ) ) );
			if ( is_file( $file['path'] ) ) {
				unset( $file['content'] );
			}
			$files[] = $file;
		}
	}
	$agent = wp_get_agent( $item['id'] );
	$config = apply_filters( 'agents_api_runtime_agent_config', $agent->get_default_config(), $agent, array( 'agent' => $item['id'] ) );
	$config = is_array( $config ) ? $config : array();
	foreach ( array( 'system_prompt', 'instructions', 'system', 'prompt' ) as $key ) {
		if ( is_string( $config[ $key ] ?? null ) && '' !== trim( $config[ $key ] ) ) {
			array_unshift( $files, array( 'filename' => 'Instructions', 'layer' => 'agent', 'path' => '', 'content' => $config[ $key ] ) );
			break;
		}
	}
	$model = empty( $model['model'] ) ? $config : $model;
	$tools = $tool_list ? $tool_list->execute( array( 'agent_slug' => $item['id'] ) ) : null;
	$unrun[ $item['id'] ] = array( 'provider' => (string) ( $model['provider'] ?? '' ), 'model' => (string) ( $model['model'] ?? '' ), 'files' => $files, 'toolPolicy' => $config['tool_policy'] ?? null, 'tools' => is_array( $tools ) ? $tools['tools'] : array() );
}`;

const POLICY_PHP = `$members = 'AgentsAPI\\Core\\Database\\Chat\\WP_Agent_Conversation_Member_Store';
$policy = is_callable( array( $members, 'site_policy' ) ) ? $members::site_policy() : array();`;

// WP-CLI arguments that print a site's agents, and with `withBots`, what WordPress Studio needs to
// have them in its chats. A pulled site's database can still hold the live site's address, so
// WordPress gets the local one, as Studio's server gives it.
export function siteAgentsCommand( siteUrl: string, withBots = false ): string[] {
	const url = siteUrl.replace( /[\\']/g, '\\$&' );
	const define = [ 'WP_HOME', 'WP_SITEURL' ]
		.map( ( name ) => `defined( '${ name }' ) || define( '${ name }', '${ url }' );` )
		.join( ' ' );
	return [
		`--exec=${ define }`,
		'eval',
		withBots
			? `${ SITE_AGENTS_PHP }
${ UNRUN_AGENTS_PHP }
${ POLICY_PHP }
echo json_encode( array( 'agents' => $agents, 'policy' => (object) $policy, 'unrun' => (object) $unrun ) );`
			: `${ SITE_AGENTS_PHP }
echo json_encode( array( 'agents' => $agents ) );`,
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
	// A chat can read it at any time.
	await replaceFile( file, JSON.stringify( output ) );
}

/** A bot that lives on a local site, where its memory stays, and takes part in the chats there. */
export interface LocalSiteBot {
	id: string;
	name: string;
	agentId: string;
	card: string;
	policy: Record< string, unknown >;
	// What WordPress Studio runs it with. Without it, the site's own runtime does.
	run?: Pick< OrganizationBot, 'provider' | 'model' | 'files' | 'toolPolicy' > & {
		tools?: z.infer< typeof siteBotToolSchema >[];
	};
}

/** The bots that live on a local site, as the site last listed them. */
export async function readSiteBots( siteId: string ): Promise< LocalSiteBot[] > {
	try {
		const {
			agents,
			policy = {},
			unrun = {},
		} = outputSchema.parse( JSON.parse( await fs.readFile( getSiteBotsPath( siteId ), 'utf8' ) ) );
		return agents.map( ( { id, name, card } ) => ( {
			id: getSiteBotId( siteId, id ),
			name,
			agentId: id,
			card,
			policy,
			run: unrun[ id ],
		} ) );
	} catch {
		return [];
	}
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
	const withBots = isMultiplayerEnabled();
	const stdout = await captureWpCli( execute, site.path, siteAgentsCommand( url, withBots ) );
	const output = parseOutput( stdout );
	if ( withBots ) {
		await saveSiteBots( site.id, output );
	}
	return describeSiteAgents( output.agents, new URL( url ).origin );
}
