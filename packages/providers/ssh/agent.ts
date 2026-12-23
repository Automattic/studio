import { __ } from '@wordpress/i18n';
import { createSiteAgentConnection, type SiteAgentKeychain } from '../site-agent';
import { RemoteSiteError } from '../errors';
import { inSite, shellQuote, uploadWpCli, withSsh, wpJson, type SshConnection } from './shell';
import type { SshSite } from './descriptor';
import type { AiConnection, SiteAgentOptions } from '../types';

interface SshAgentHost {
	findSite( id: string ): Promise< SshSite | undefined >;
	getKeychain(): Promise< SiteAgentKeychain | undefined >;
}

let host: SshAgentHost | undefined;

// The CLI supplies saved site details and its keychain without giving providers access to config storage.
export function setSshAgentHost( value: SshAgentHost ): void {
	host = value;
}

export async function runPhp(
	site: SshConnection,
	url: string,
	php: string,
	wpUser: string,
	signal?: AbortSignal
): Promise< unknown > {
	const { exitCode, stdout } = await withSsh( site, async ( ssh ) => {
		const wpCli = await uploadWpCli( ssh, site );
		return ssh.exec(
			`${ inSite( site, wpCli, { loadSite: true } ) }\nSTUDIO_WP_USER=${ shellQuote(
				wpUser
			) } studio_wp --url=${ shellQuote( url ) } eval ${ shellQuote( php ) }`,
			{ signal }
		);
	} );
	return exitCode === 0 ? wpJson( stdout ) : undefined;
}

export function connectAgent(
	id: string,
	options: SiteAgentOptions,
	connection: ( site: SshSite ) => SshConnection
): AiConnection {
	const { agentId } = options;
	return createSiteAgentConnection(
		options,
		async () => host?.getKeychain(),
		async () => {
			const site = await host?.findSite( id );
			const card =
				site?.agents?.some( ( agent ) => agent.id === agentId ) && site.agentCards?.[ agentId ];
			if ( ! site || ! card ) {
				throw new RemoteSiteError(
					__( 'This site’s agent is unavailable. Connect the site again.' ),
					'ssh_agent'
				);
			}
			return {
				card,
				keyPrefix: 'ssh.agent',
				siteId: id,
				wpUser: site.wpUser?.trim() ?? '',
				unknownUserMessage: __(
					'Enter an existing WordPress user in the site’s connection settings.'
				),
				runPhp: ( php, wpUser, signal ) =>
					runPhp( connection( site ), site.url, php, wpUser, signal ),
			};
		}
	);
}
