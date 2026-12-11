import { createHash } from 'node:crypto';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { createA2AConnection, readAgentCard } from '../a2a';
import { RemoteSiteError } from '../errors';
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

// The form identifies the SSH login, not a WordPress user.
const CREATE_PASSWORD = `if ( ! function_exists( 'wp_is_application_passwords_available' ) || ! wp_is_application_passwords_available() ) {
	return;
}
$users = get_users( array( 'role' => 'administrator', 'orderby' => 'ID', 'order' => 'ASC', 'number' => 1 ) );
if ( ! $users || ! wp_is_application_passwords_available_for_user( $users[0] ) ) {
	return;
}
$user = $users[0];
$result = WP_Application_Passwords::create_new_application_password( $user->ID, array( 'name' => 'WordPress Studio' ) );
if ( ! is_wp_error( $result ) ) {
	echo json_encode( array( 'user_login' => $user->user_login, 'password' => $result[0] ) );
}`;

const credentialsSchema = z.object( {
	user_login: z.string().min( 1 ),
	password: z.string().min( 1 ),
} );

async function createPassword( site: SshConnection, url: string, signal?: AbortSignal ) {
	signal?.throwIfAborted();
	const result = await withSsh( site, async ( ssh ) => {
		const wpCli = await uploadWpCli( ssh, site );
		return ssh.exec(
			`${ inSite( site, wpCli, { loadSite: true } ) }\nstudio_wp --url=${ shellQuote(
				url
			) } eval ${ shellQuote( CREATE_PASSWORD ) }`,
			{ signal }
		);
	} );
	const parsed = credentialsSchema.safeParse( wpJson( result.stdout ) );
	if ( result.exitCode !== 0 || ! parsed.success ) {
		throw new RemoteSiteError(
			__(
				'Could not create a WordPress application password. Check that application passwords are enabled for a site administrator.'
			),
			'ssh_agent_password'
		);
	}
	return parsed.data;
}

export function connectAgent(
	id: string,
	{ agentId, sessionId, model }: { agentId: string; sessionId: string; model?: string },
	connection: ( site: SshSite ) => SshConnection
): AiConnection {
	return createA2AConnection( {
		contextId: sessionId,
		model,
		async resolve( signal ) {
			const runtime = host;
			const site = await runtime?.findSite( id );
			const card =
				site?.agents?.some( ( agent ) => agent.id === agentId ) && site.agentCards?.[ agentId ];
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
						'WordPress Studio needs a system keychain to store this site’s application password.'
					),
					'ssh_agent_keychain'
				);
			}
			const name = `ssh.agent.${ createHash( 'sha256' ).update( id ).digest( 'hex' ) }`;
			const headers = ( { user_login, password }: z.infer< typeof credentialsSchema > ) => ( {
				Authorization: `Basic ${ Buffer.from( `${ user_login }:${ password }` ).toString(
					'base64'
				) }`,
			} );
			const refreshHeaders = async ( refreshSignal?: AbortSignal ) => {
				const credentials = await createPassword( connection( site ), site.url, refreshSignal );
				await keychain.write( name, JSON.stringify( credentials ) );
				return headers( credentials );
			};
			const stored = await keychain.read( name );
			const cached = credentialsSchema.safeParse( stored && wpJson( stored ) );
			return {
				endpoint: url,
				headers: cached.success ? headers( cached.data ) : await refreshHeaders( signal ),
				refreshHeaders,
				redirect: 'error',
			};
		},
	} );
}
