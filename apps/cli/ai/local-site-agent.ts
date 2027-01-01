import { readFile } from 'node:fs/promises';
import tls from 'node:tls';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { getKeychain } from '@studio/common/lib/keychain';
import { DEFAULT_ADMIN_USERNAME } from '@studio/common/lib/passwords';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { ROOT_CA_CERT_PATH } from '@studio/common/lib/root-ca-trust';
import {
	parseSiteAbilities,
	SITE_ABILITIES_PHP,
	type SiteAbility,
} from '@studio/common/sites/site-abilities';
import { parseSiteAgents, siteAgentsCommand } from '@studio/common/sites/site-agents';
import { getSiteUrl } from '@studio/common/sites/site-url';
import { RemoteSiteError, type AiConnection, type SiteAgentOptions } from '@studio/providers';
import { abilityPhp, runSiteAbilities, runSiteAbility } from '@studio/providers/site-abilities';
import { createSiteAgentConnection } from '@studio/providers/site-agent';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import type { MemoryChange } from '@studio/agent/core/system-prompt';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// What the command printed, only when it succeeded.
async function runWpCli(
	site: ConfigSite,
	args: string[],
	{ env, signal }: { env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {}
): Promise< string | undefined > {
	signal?.throwIfAborted();
	using command = await runWpCliCommand( site, args, {
		phpVersion: resolveSupportedPhpVersion( site.phpVersion ),
		env,
	} );
	const stop = () => command[ Symbol.dispose ]();
	signal?.addEventListener( 'abort', stop, { once: true } );
	try {
		const { exitCode, stdoutText } = command.response;
		const [ code, stdout ] = await Promise.all( [ exitCode, stdoutText ] );
		signal?.throwIfAborted();
		return code === 0 ? stdout : undefined;
	} finally {
		signal?.removeEventListener( 'abort', stop );
	}
}

async function runPhp(
	site: ConfigSite,
	php: string,
	env: NodeJS.ProcessEnv,
	signal?: AbortSignal
): Promise< unknown > {
	const stdout = await runWpCli( site, [ 'eval', php ], { env, signal } );
	try {
		return stdout && parseJsonFromPhpOutput( stdout );
	} catch {
		return undefined;
	}
}

const SET_CHAT_DISPLAY_NAME = `$user = get_user_by( 'login', getenv( 'STUDIO_WP_USER' ) );
$name = getenv( 'STUDIO_WP_DISPLAY_NAME' );
if ( $user && $name !== false && $name !== '' && $user->display_name === $user->user_login && $name !== $user->display_name ) {
	wp_update_user( array( 'ID' => $user->ID, 'display_name' => wp_slash( $name ) ) );
}`;

// Share the attempt across concurrent turns, even if the site can't make the update.
const chatDisplayNames = new Map< string, Promise< void > >();

async function prepareChatDisplayName( site: ConfigSite ): Promise< void > {
	if ( ! chatDisplayNames.has( site.id ) ) {
		const name = ( await readAuthToken().catch( () => null ) )?.displayName.trim();
		if ( name && ! chatDisplayNames.has( site.id ) ) {
			const attempt = runPhp( site, SET_CHAT_DISPLAY_NAME, {
				STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME,
				STUDIO_WP_DISPLAY_NAME: name,
			} ).then(
				() => {},
				() => {}
			);
			chatDisplayNames.set( site.id, attempt );
		}
	}
	await chatDisplayNames.get( site.id );
}

// Restoring a checkpoint, pulling or importing replaces the site's passwords. WordPress then takes the
// saved one for an anonymous request, which Agents API answers with 403 rather than 401.
const HAS_PASSWORD = `$user = get_user_by( 'login', getenv( 'STUDIO_WP_USER' ) );
$found = false;
foreach ( $user ? WP_Application_Passwords::get_user_application_passwords( $user->ID ) : array() as $item ) {
	$found = $found || WP_Application_Passwords::check_password( getenv( 'STUDIO_WP_PASSWORD' ), $item['password'] );
}
echo json_encode( array( 'found' => $found ) );`;

// Node doesn't read the system's trust store, where Studio adds the CA that signs its sites'
// HTTPS certificates.
async function trustStudioCertificates(): Promise< void > {
	const certificate = await readFile( ROOT_CA_CERT_PATH, 'utf8' ).catch( () => undefined );
	const trusted = tls.getCACertificates( 'default' );
	if ( certificate && ! trusted.includes( certificate ) ) {
		tls.setDefaultCACertificates( [ ...trusted, certificate ] );
	}
}

async function findAgentCard( site: ConfigSite, agentId: string, signal?: AbortSignal ) {
	try {
		const stdout = await runWpCli( site, siteAgentsCommand( getSiteUrl( site ) ), { signal } );
		return parseSiteAgents( stdout ?? '' ).find( ( { id } ) => id === agentId )?.card;
	} catch {
		signal?.throwIfAborted();
		return undefined;
	}
}

// A running local site's own agent, which a chat that chose it talks to in place of the model.
export function resolveLocalSiteAgent(
	site: ConfigSite | undefined,
	running: boolean,
	// `card` is the agent's, when the caller has it.
	options: SiteAgentOptions & { card?: string }
): AiConnection {
	return createSiteAgentConnection( options, getKeychain, async ( signal ) => {
		if ( site && ! running ) {
			throw new RemoteSiteError(
				__( 'Start the site to chat with its agent.' ),
				'site_agent_stopped'
			);
		}
		const card =
			site && ( options.card ?? ( await findAgentCard( site, options.agentId, signal ) ) );
		if ( ! card ) {
			throw new RemoteSiteError( __( 'This site’s agent is unavailable.' ), 'site_agent' );
		}
		const { origin, protocol } = new URL( getSiteUrl( site ) );
		if ( protocol === 'https:' ) {
			await trustStudioCertificates();
		}
		await prepareChatDisplayName( site );
		return {
			card,
			keyPrefix: 'local.agent',
			siteId: site.id,
			wpUser: site.adminUsername ?? DEFAULT_ADMIN_USERNAME,
			unknownUserMessage: __(
				'WordPress Studio could not find the site’s administrator. Check the admin username in the site’s settings.'
			),
			trustedOrigin: origin,
			hasPassword: async ( { user_login, password }, runSignal ) => {
				const env = { STUDIO_WP_USER: user_login, STUDIO_WP_PASSWORD: password };
				const result = await runPhp( site, HAS_PASSWORD, env, runSignal );
				return ! z.object( { found: z.literal( false ) } ).safeParse( result ).success;
			},
			runPhp: ( php, wpUser, runSignal ) =>
				runPhp( site, php, { STUDIO_WP_USER: wpUser }, runSignal ),
		};
	} );
}

/**
 * Adds a message and the reply WordPress Studio wrote as a site's bot to the bot's own chat on the
 * site, under the id that chat has when the site runs the bot.
 */
export async function saveSiteBotReply(
	site: ConfigSite,
	agentId: string,
	chat: string,
	message: string,
	reply: string
): Promise< void > {
	await prepareChatDisplayName( site );
	const append = abilityPhp( 'agents/append-conversation-session', {
		session_id: chat,
		messages: [
			{ role: 'user', content: message },
			{ role: 'assistant', content: reply },
		],
	} );
	const chatInput = Buffer.from( JSON.stringify( { agent: agentId, session_id: chat } ) ).toString(
		'base64'
	);
	const result = await runSiteAbilities(
		'agents/append-conversation-session',
		// Agents API 0.63 or later can start a chat under an id. With an older one the chat is only in
		// WordPress Studio. Starting it fails from the second reply on, when it's there.
		`$create = wp_get_ability( 'agents/create-conversation-session' );
if ( ! isset( $create->get_input_schema()['properties']['session_id'] ) ) {
	echo '{}';
	return;
}
$create->execute( json_decode( base64_decode( '${ chatInput }' ), true ) );
${ append }`,
		( php ) => runPhp( site, php, { STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME } )
	);
	assertSaved( result );
}

/** Changes a section of one of the files a site's bot keeps there. */
export async function saveSiteBotMemory(
	site: ConfigSite,
	agentId: string,
	change: MemoryChange
): Promise< void > {
	const input = Buffer.from( JSON.stringify( { agentId, change } ) ).toString( 'base64' );
	const result = await runSiteAbilities(
		'datamachine/update-agent-memory',
		`$input = json_decode( base64_decode( '${ input }' ), true );
$agent = $run( 'datamachine/list-injectable-memory-files', array( 'agent_slug' => $input['agentId'] ) )['agent'] ?? array();
// An older Data Machine ignores the slug, and without an id the change goes to another agent.
if ( empty( $agent['agent_id'] ) || ( $agent['agent_slug'] ?? '' ) !== $input['agentId'] ) {
	$fail( 'outdated_agents_api' );
}
echo json_encode( $run( 'datamachine/update-agent-memory', array( 'agent_id' => $agent['agent_id'] ) + $input['change'] ) );`,
		( php ) => runPhp( site, php, { STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME } )
	);
	assertSaved( result );
}

/** Runs a tool a site's bot has there, as that bot. The site refuses one its policy leaves out. */
export async function runSiteBotTool(
	site: ConfigSite,
	agentId: string,
	tool: string,
	parameters: Record< string, unknown >,
	signal?: AbortSignal
): Promise< unknown > {
	const result = await runSiteAbility(
		'datamachine/run-agent-tool',
		{ agent_slug: agentId, tool, parameters },
		( php ) =>
			runPhp( site, php, { STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME }, signal )
	);
	const { success, error, ...rest } = z
		.object( {
			success: z.boolean().optional(),
			error: z.string().optional(),
			result: z.unknown().optional(),
		} )
		.loose()
		.parse( result ?? { error: 'The site didn’t answer.' } );
	if ( error || success === false ) {
		throw new Error( error ?? 'The tool failed.' );
	}
	return rest.result ?? rest;
}

/** What the site can do. None when it can't say. */
export async function readLocalSiteAbilities( site: ConfigSite ): Promise< SiteAbility[] > {
	try {
		return parseSiteAbilities( await runPhp( site, SITE_ABILITIES_PHP, {} ) );
	} catch {
		return [];
	}
}

const RUN_ABILITY = `$user = get_user_by( 'login', getenv( 'STUDIO_WP_USER' ) );
wp_set_current_user( $user ? $user->ID : 0 );
$call = json_decode( base64_decode( getenv( 'STUDIO_ABILITY_CALL' ) ), true );
$ability = wp_get_ability( $call['ability'] );
$input = $call['input'] ?? null;
// WordPress refuses even an empty input for an ability that takes none.
if ( array() === $input && $ability && ! $ability->get_input_schema() ) {
	$input = null;
}
$result = $ability ? $ability->execute( $input ) : new WP_Error( 'missing', 'The site no longer has this ability.' );
echo json_encode( is_wp_error( $result ) ? array( 'error' => $result->get_error_message() ) : array( 'result' => $result ) );`;

/** Runs one of the site's abilities as its administrator. The ability still checks that user. */
export async function runLocalSiteAbility(
	site: ConfigSite,
	call: { ability: string; input: unknown },
	signal?: AbortSignal
): Promise< unknown > {
	const { error, result } = z
		.object( { error: z.string().optional(), result: z.unknown().optional() } )
		.parse(
			( await runPhp(
				site,
				RUN_ABILITY,
				{
					STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME,
					STUDIO_ABILITY_CALL: Buffer.from( JSON.stringify( call ) ).toString( 'base64' ),
				},
				signal
			) ) || { error: 'The site didn’t answer.' }
		);
	if ( error !== undefined ) {
		throw new Error( error || 'The ability failed.' );
	}
	return result ?? null;
}

// Agents API takes a decision only from someone signed in, which PHP run here isn't. This says who
// decided: the site's administrator, who answered in WordPress Studio.
const RESOLVE_APPROVAL = `$user = get_user_by( 'login', getenv( 'STUDIO_WP_USER' ) );
wp_set_current_user( $user ? $user->ID : 0 );
$ability = wp_get_ability( 'agents/resolve-pending-action' );
if ( $user && $ability ) {
	add_filter( 'agents_api_execution_principal', static fn() => AgentsAPI\\AI\\WP_Agent_Execution_Principal::user_session( $user->ID, '__wordpress_user__', 'cli' ), PHP_INT_MAX );
}
$result = $user && $ability
	? $ability->execute( json_decode( base64_decode( getenv( 'STUDIO_DECISION' ) ), true ) )
	: new WP_Error( 'missing', 'The site can’t take this decision.' );
echo json_encode( is_wp_error( $result ) ? array( 'error' => $result->get_error_message() ) : array( 'resolved' => true, 'result' => $result['result'] ?? null ) );`;

/**
 * Approves or declines a change the site held, as its administrator, and returns what the change
 * gave. Throws the site's own reason when it refuses, which is for the bot.
 */
export async function resolveSiteBotApproval(
	site: ConfigSite,
	id: string,
	decision: 'accept' | 'reject'
): Promise< unknown > {
	const input = { action_id: id, decision: `${ decision }ed` };
	const { error, resolved, result } = z
		.object( {
			error: z.string().optional(),
			resolved: z.boolean().optional(),
			result: z.unknown().optional(),
		} )
		.parse(
			( await runPhp( site, RESOLVE_APPROVAL, {
				STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME,
				STUDIO_DECISION: Buffer.from( JSON.stringify( input ) ).toString( 'base64' ),
			} ) ) || {}
		);
	if ( ! resolved ) {
		throw new Error( error || 'The site didn’t complete the request.' );
	}
	return result;
}

// Agents API 0.94 or later. The site still asks about what its plugins say a person must always see,
// and about what the administrator may not approve.
const APPROVE_FOR_USER = `$user = get_user_by( 'login', getenv( 'STUDIO_WP_USER' ) );
wp_set_current_user( $user ? $user->ID : 0 );
$approve = 'AgentsAPI\\\\AI\\\\Approvals\\\\agents_maybe_approve_pending_action';
$action = function_exists( $approve ) ? AgentsAPI\\AI\\Approvals\\agents_get_pending_action_store()?->get( getenv( 'STUDIO_ACTION' ) ) : null;
add_filter( 'agents_api_approval_mode', static fn() => 'approve', PHP_INT_MAX );
$settled = $action ? $approve( $action ) : null;
$result = $settled['result'] ?? null;
echo json_encode( is_wp_error( $result ) ? array( 'error' => $result->get_error_message() ) : array( 'approved' => null !== $settled, 'result' => $result ) );`;

/**
 * Has the site make a change it held, for a user who chose not to be asked. Undefined when the site
 * wants them asked about this one. Throws the site's own reason when the change failed.
 */
export async function approveSiteBotChange(
	site: ConfigSite,
	id: string
): Promise< { result: unknown } | undefined > {
	const { error, approved, result } = z
		.object( {
			error: z.string().optional(),
			approved: z.boolean().optional(),
			result: z.unknown().optional(),
		} )
		.parse(
			( await runPhp( site, APPROVE_FOR_USER, {
				STUDIO_WP_USER: site.adminUsername ?? DEFAULT_ADMIN_USERNAME,
				STUDIO_ACTION: id,
			} ) ) || {}
		);
	if ( approved === undefined ) {
		throw new Error( error || 'The site didn’t complete the request.' );
	}
	return approved ? { result } : undefined;
}

function assertSaved( result: unknown ) {
	const { error } = z
		.object( { error: z.string().optional() } )
		.parse( result ?? { error: 'wp_cli' } );
	if ( error ) {
		throw new Error( error );
	}
}
