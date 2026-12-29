import { __ } from '@wordpress/i18n';
import {
	createSiteAgentConnection,
	isLoopbackHost,
	resolveSiteAgentEndpoint,
	type SiteAgentAccess,
	type SiteAgentKeychain,
} from '../site-agent';
import { RemoteSiteError } from '../errors';
import { agentForward } from './agent-forward';
import { inSite, shellQuote, uploadWpCli, withSsh, wpJson, type SshConnection } from './shell';
import type { SshSite } from './descriptor';
import type { AiConnection, SiteAgentOptions } from '../types';

interface SshAgentHost {
	findSite( id: string ): Promise< SshSite | undefined >;
	getKeychain(): Promise< SiteAgentKeychain | undefined >;
}

let host: SshAgentHost | undefined;

// Each host supplies saved site details and the keychain without giving providers access to config storage.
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

async function openSite(
	id: string,
	agentId: string,
	connection: ( site: SshSite ) => SshConnection
): Promise< SiteAgentAccess > {
	const site = await host?.findSite( id );
	const card =
		site?.agents?.some( ( agent ) => agent.id === agentId ) && site.agentCards?.[ agentId ];
	if ( ! site || ! card ) {
		throw new RemoteSiteError(
			__( 'This site’s agent is unavailable. Connect the site again.' ),
			'ssh_agent'
		);
	}
	const cardUrl = new URL( card );
	const forward =
		isLoopbackHost( new URL( site.url ).hostname ) &&
		isLoopbackHost( cardUrl.hostname ) &&
		[ 'http:', 'https:' ].includes( cardUrl.protocol );
	return {
		card,
		...( forward && { fetch: agentForward( id, connection( site ), cardUrl ) } ),
		keyPrefix: 'ssh.agent',
		siteId: id,
		wpUser: site.wpUser?.trim() ?? '',
		unknownUserMessage: __( 'Enter an existing WordPress user in the site’s connection settings.' ),
		runPhp: ( php, wpUser, signal ) => runPhp( connection( site ), site.url, php, wpUser, signal ),
	};
}

const getKeychain = async () => host?.getKeychain();

export function connectAgent(
	id: string,
	options: SiteAgentOptions,
	connection: ( site: SshSite ) => SshConnection
): AiConnection {
	return createSiteAgentConnection( options, getKeychain, () =>
		openSite( id, options.agentId, connection )
	);
}

export function resolveAgentEndpoint(
	id: string,
	agentId: string,
	connection: ( site: SshSite ) => SshConnection
) {
	return resolveSiteAgentEndpoint( getKeychain, () => openSite( id, agentId, connection ) );
}
