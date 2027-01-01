import { createHash } from 'node:crypto';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from './errors';
import { createA2AConnection, readAgentCard, readAgentIcon, UnsupportedAgentError } from './a2a';
import type { AgentFetch, EndpointOptions } from './a2a/request';
import type { AiConnection, SiteAgent, SiteAgentOptions } from './types';

// The agents a WordPress site runs itself with Agents API: finding them and chatting with one.
// PHP runs through WP-CLI, over SSH or on this computer.

// Collects the site's human-facing agents in `$agents`, as `siteAgentsSchema` describes them.
export const SITE_AGENTS_PHP = `$agents = array();
if ( function_exists( 'wp_get_agents' ) ) {
	foreach ( wp_get_agents() as $agent ) {
		if ( method_exists( $agent, 'is_human_facing' ) && $agent->is_human_facing() ) {
			$slug = $agent->get_slug();
			$agents[] = array(
				'id' => $slug,
				'name' => $agent->get_label(),
				'card' => rest_url( 'agents-api/v1/agent/' . $slug . '/agent-card.json' ),
				'icon' => method_exists( $agent, 'get_icon_url' ) ? $agent->get_icon_url() : '',
			);
		}
	}
}`;

export const siteAgentsSchema = z.array(
	z.object( { id: z.string(), name: z.string(), card: z.string(), icon: z.string() } )
);

// The agents as the UI lists them. `trustedOrigin` may serve icons without HTTPS.
export async function describeSiteAgents(
	agents: z.infer< typeof siteAgentsSchema >,
	trustedOrigin?: string
): Promise< SiteAgent[] > {
	return Promise.all(
		agents.map( async ( { id, name, icon: url } ) => {
			const icon = url ? await readAgentIcon( url, trustedOrigin ) : undefined;
			return { id, name, ...( icon ? { icon } : {} ) };
		} )
	);
}

// Finds the WordPress user named in STUDIO_WP_USER, or the only administrator, as `$user`.
export const SITE_USER_PHP = `$wp_user = getenv( 'STUDIO_WP_USER' );
if ( '' !== $wp_user ) {
	$user = get_user_by( 'login', $wp_user ) ?: get_user_by( 'email', $wp_user );
} else {
	$admins = get_users( array( 'role' => 'administrator', 'number' => 2 ) );
	$user = 1 === count( $admins ) ? $admins[0] : false;
}`;

const CREATE_PASSWORD = `if ( ! function_exists( 'wp_create_agent_application_password' ) ) {
	echo json_encode( array( 'error' => 'outdated_agents_api' ) );
	return;
}
${ SITE_USER_PHP }
if ( ! $user ) {
	echo json_encode( array( 'error' => 'wordpress_user' ) );
	return;
}
$result = wp_create_agent_application_password( $user->ID, 'WordPress Studio' );
if ( ! is_wp_error( $result ) ) {
	echo json_encode( array( 'user_login' => $user->user_login, 'password' => $result[0] ) );
}`;

const credentialsSchema = z.object( {
	user_login: z.string().min( 1 ),
	password: z.string().min( 1 ),
} );
export type SiteAgentCredentials = z.infer< typeof credentialsSchema >;

const creationErrorSchema = z.object( {
	error: z.enum( [ 'outdated_agents_api', 'wordpress_user' ] ),
} );

export interface SiteAgentKeychain {
	read( name: string ): Promise< string | undefined >;
	write( name: string, value: string ): Promise< void >;
}

export interface SiteAgentAccess {
	card: string;
	fetch?: AgentFetch;
	// The keychain keeps one password per site and WordPress user, under this prefix.
	keyPrefix: string;
	siteId: string;
	// A login or email. Empty means the site's only administrator.
	wpUser: string;
	unknownUserMessage: string;
	// An origin that may take credentials over plain HTTP although it isn't a loopback host.
	trustedOrigin?: string;
	// Whether WordPress still has a saved password, where that can be checked before the turn.
	// Without it, only a request WordPress answers with 401 replaces the password.
	hasPassword?( credentials: SiteAgentCredentials, signal?: AbortSignal ): Promise< boolean >;
	// Runs PHP on the site with STUDIO_WP_USER set. Returns the JSON it printed, or undefined when
	// it failed or printed none.
	runPhp( php: string, wpUser: string, signal?: AbortSignal ): Promise< unknown >;
}

export function isLoopbackHost( hostname: string ): boolean {
	return [ 'localhost', '127.0.0.1', '[::1]' ].includes( hostname );
}

function readStored( stored: string | undefined ): SiteAgentCredentials | undefined {
	try {
		return stored ? credentialsSchema.safeParse( JSON.parse( stored ) ).data : undefined;
	} catch {
		return undefined;
	}
}

async function createPassword(
	{ runPhp, wpUser, unknownUserMessage }: SiteAgentAccess,
	signal?: AbortSignal
): Promise< SiteAgentCredentials > {
	signal?.throwIfAborted();
	const output = await runPhp( CREATE_PASSWORD, wpUser, signal );
	const credentials = credentialsSchema.safeParse( output );
	if ( credentials.success ) {
		return credentials.data;
	}
	const failure = creationErrorSchema.safeParse( output );
	let message: string = __(
		'Could not create an agent-scoped application password. Check that application passwords are enabled for the WordPress user.'
	);
	if ( failure.success ) {
		message =
			failure.data.error === 'outdated_agents_api'
				? __( 'Update the site’s Agents API to use agent-scoped application passwords.' )
				: unknownUserMessage;
	}
	throw new RemoteSiteError( message, 'site_agent_password' );
}

// The passwords being created, so requests made at once share one.
const newPasswords = new Map< string, Promise< SiteAgentCredentials > >();

// The agent's A2A endpoint, with the user's credentials for it.
export async function resolveSiteAgentEndpoint(
	getKeychain: () => Promise< SiteAgentKeychain | undefined >,
	openSite: ( signal?: AbortSignal ) => Promise< SiteAgentAccess >,
	signal?: AbortSignal
): Promise< EndpointOptions > {
	const access = await openSite( signal );
	const { card, keyPrefix, siteId, wpUser, trustedOrigin } = access;
	const { url, capabilities } = await readAgentCard( card, {
		fetch: access.fetch,
		signal,
		redirect: 'error',
	} ).catch( ( error: unknown ) => {
		throw error instanceof UnsupportedAgentError
			? new RemoteSiteError(
					__( 'Update the site’s Agents API to use A2A 1.0.' ),
					'site_agent_version'
			  )
			: error;
	} );
	const endpoint = new URL( url );
	if (
		endpoint.origin !== new URL( card ).origin ||
		( endpoint.protocol !== 'https:' &&
			endpoint.origin !== trustedOrigin &&
			! isLoopbackHost( endpoint.hostname ) )
	) {
		throw new RemoteSiteError(
			__(
				'The site’s agent must accept credentials over HTTPS on the same origin as its Agent Card.'
			),
			'site_agent_url'
		);
	}
	const keychain = await getKeychain();
	if ( ! keychain ) {
		throw new RemoteSiteError(
			__(
				'WordPress Studio needs a system keychain to store this site’s agent-scoped application password.'
			),
			'site_agent_keychain'
		);
	}
	const key = createHash( 'sha256' ).update( JSON.stringify( [ siteId, wpUser ] ) );
	const name = `${ keyPrefix }.${ key.digest( 'hex' ) }`;
	const headers = ( { user_login, password }: SiteAgentCredentials ) => ( {
		Authorization: `Basic ${ Buffer.from( `${ user_login }:${ password }` ).toString( 'base64' ) }`,
	} );
	const refreshHeaders = async ( refreshSignal?: AbortSignal ) => {
		let password = newPasswords.get( name );
		if ( ! password ) {
			password = createPassword( access, refreshSignal )
				.then( async ( credentials ) => {
					await keychain.write( name, JSON.stringify( credentials ) );
					return credentials;
				} )
				.finally( () => newPasswords.delete( name ) );
			newPasswords.set( name, password );
		}
		return headers( await password );
	};
	const cached = readStored( await keychain.read( name ) );
	const reusable =
		cached && ( ( await access.hasPassword?.( cached, signal ) ) ?? true ) ? cached : undefined;
	return {
		endpoint: url,
		...( access.fetch && { fetch: access.fetch } ),
		headers: reusable ? headers( reusable ) : await refreshHeaders( signal ),
		refreshHeaders,
		redirect: 'error',
		streaming: capabilities.streaming ?? false,
	};
}

export function createSiteAgentConnection(
	{ agentId, sessionId, model, client, mentions, missed, files, answer }: SiteAgentOptions,
	getKeychain: () => Promise< SiteAgentKeychain | undefined >,
	openSite: ( signal?: AbortSignal ) => Promise< SiteAgentAccess >
): AiConnection {
	return createA2AConnection( {
		contextId: sessionId,
		agentId,
		model,
		client,
		mentions,
		missed,
		files,
		answer,
		resolve: ( signal ) => resolveSiteAgentEndpoint( getKeychain, openSite, signal ),
	} );
}
