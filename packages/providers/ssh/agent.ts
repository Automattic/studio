import { createHash } from 'node:crypto';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { createA2AConnection, readAgentCard } from '../a2a';
import { RemoteSiteError } from '../errors';
import { connection } from './connection';
import { inSite, shellQuote, uploadWpCli, withSsh, wpJson, type SshConnection } from './shell';
import type { SshSite } from './descriptor';
import type { AiConnection } from '../types';

interface SshAgentHost {
	findSite( id: string ): Promise< SshSite | undefined >;
	getKeychain(): Promise<
		| {
				read( name: string ): Promise< string | undefined >;
				write( name: string, value: string ): Promise< void >;
		  }
		| undefined
	>;
}

let host: SshAgentHost | undefined;

// The CLI supplies saved site details and its keychain without giving providers access to config storage.
export function setSshAgentHost( value: SshAgentHost ): void {
	host = value;
}

const CREATE_PASSWORD = `if ( ! function_exists( 'wp_create_agent_application_password' ) ) {
	echo json_encode( array( 'error' => 'outdated_agents_api' ) );
	return;
}
$wp_user = getenv( 'STUDIO_WP_USER' );
if ( '' !== $wp_user ) {
	$user = get_user_by( 'login', $wp_user ) ?: get_user_by( 'email', $wp_user );
} else {
	$admins = get_users( array( 'role' => 'administrator', 'number' => 2 ) );
	$user = 1 === count( $admins ) ? $admins[0] : false;
}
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

const creationErrorSchema = z.object( {
	error: z.enum( [ 'outdated_agents_api', 'wordpress_user' ] ),
} );

async function createPassword(
	site: SshConnection,
	url: string,
	wpUser: string,
	signal?: AbortSignal
) {
	signal?.throwIfAborted();
	const result = await withSsh( site, async ( ssh ) => {
		const wpCli = await uploadWpCli( ssh, site );
		return ssh.exec(
			`${ inSite( site, wpCli, { loadSite: true } ) }\nSTUDIO_WP_USER=${ shellQuote(
				wpUser
			) } studio_wp --url=${ shellQuote( url ) } eval ${ shellQuote( CREATE_PASSWORD ) }`,
			{ signal }
		);
	} );
	const output = wpJson( result.stdout );
	if ( result.exitCode === 0 ) {
		const parsed = credentialsSchema.safeParse( output );
		if ( parsed.success ) {
			return parsed.data;
		}
		const failure = creationErrorSchema.safeParse( output );
		if ( failure.success ) {
			throw new RemoteSiteError(
				failure.data.error === 'outdated_agents_api'
					? __( 'Update the site’s Agents API to use agent-scoped application passwords.' )
					: __( 'Enter an existing WordPress user in the site’s connection settings.' ),
				'ssh_agent_password'
			);
		}
	}
	throw new RemoteSiteError(
		__(
			'Could not create an agent-scoped application password. Check that application passwords are enabled for the WordPress user.'
		),
		'ssh_agent_password'
	);
}

// What reaching a site's agent over HTTP takes: its origin, the endpoint its Agent Card names, and
// Basic auth with an agent-scoped application password for the site's WordPress user.
interface SiteAgentAuth {
	origin: string;
	endpoint: string;
	headers: Record< string, string >;
	refreshHeaders: ( signal?: AbortSignal ) => Promise< Record< string, string > >;
}

// Resolves the site's agent (`agentId`, or the site's first) and the credentials for it, creating
// the application password over SSH when the keychain has none.
export async function resolveSiteAgentAuth(
	id: string,
	{ agentId, signal }: { agentId?: string; signal?: AbortSignal } = {}
): Promise< SiteAgentAuth > {
	const runtime = host;
	const site = await runtime?.findSite( id );
	const agent = agentId
		? site?.agents?.find( ( candidate ) => candidate.id === agentId )
		: site?.agents?.[ 0 ];
	const card = agent && site?.agentCards?.[ agent.id ];
	if ( ! site || ! card ) {
		throw new RemoteSiteError(
			__( 'This site’s agent is unavailable. Connect the site again.' ),
			'ssh_agent'
		);
	}
	const { url } = await readAgentCard( card, { signal, redirect: 'error' } );
	const endpoint = new URL( url );
	if (
		endpoint.origin !== new URL( card ).origin ||
		( endpoint.protocol !== 'https:' &&
			! [ 'localhost', '127.0.0.1', '[::1]' ].includes( endpoint.hostname ) )
	) {
		throw new RemoteSiteError(
			__(
				'The site’s agent must accept credentials over HTTPS on the same origin as its Agent Card.'
			),
			'ssh_agent_url'
		);
	}
	const keychain = await runtime?.getKeychain();
	if ( ! keychain ) {
		throw new RemoteSiteError(
			__(
				'WordPress Studio needs a system keychain to store this site’s agent-scoped application password.'
			),
			'ssh_agent_keychain'
		);
	}
	const wpUser = site.wpUser?.trim() ?? '';
	// One password per site and WordPress user.
	const key = createHash( 'sha256' ).update( JSON.stringify( [ id, wpUser ] ) );
	const name = `ssh.agent.${ key.digest( 'hex' ) }`;
	const headers = ( { user_login, password }: z.infer< typeof credentialsSchema > ) => ( {
		Authorization: `Basic ${ Buffer.from( `${ user_login }:${ password }` ).toString( 'base64' ) }`,
	} );
	const refreshHeaders = async ( refreshSignal?: AbortSignal ) => {
		const credentials = await createPassword( connection( site ), site.url, wpUser, refreshSignal );
		await keychain.write( name, JSON.stringify( credentials ) );
		return headers( credentials );
	};
	const stored = await keychain.read( name );
	const cached = credentialsSchema.safeParse( stored && wpJson( stored ) );
	return {
		origin: endpoint.origin,
		endpoint: url,
		headers: cached.success ? headers( cached.data ) : await refreshHeaders( signal ),
		refreshHeaders,
	};
}

export function connectAgent(
	id: string,
	{ agentId, sessionId, model }: { agentId: string; sessionId: string; model?: string }
): AiConnection {
	return createA2AConnection( {
		contextId: sessionId,
		model,
		async resolve( signal ) {
			const { endpoint, headers, refreshHeaders } = await resolveSiteAgentAuth( id, {
				agentId,
				signal,
			} );
			return { endpoint, headers, refreshHeaders, redirect: 'error' };
		},
	} );
}
