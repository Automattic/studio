import { __ } from '@wordpress/i18n';
import {
	createSiteAgentConnection,
	describeSiteAgents,
	SITE_AGENTS_PHP,
	siteAgentsSchema,
	resolveSiteAgentEndpoint,
	type SiteAgentAccess,
	type SiteAgentKeychain,
} from '../site-agent';
import { RemoteSiteError } from '../errors';
import { isLoopbackHost } from '../loopback';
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

async function readSiteAgents( site: SshSite, connection: ( site: SshSite ) => SshConnection ) {
	const output = await runPhp(
		connection( site ),
		site.url,
		`${ SITE_AGENTS_PHP }\necho json_encode( $agents );`,
		site.wpUser?.trim() ?? ''
	);
	return siteAgentsSchema.safeParse( output ).data;
}

export async function findSshSite( id: string ): Promise< SshSite > {
	const site = await host?.findSite( id );
	if ( ! site ) {
		throw new RemoteSiteError( __( 'This site is no longer connected.' ), 'ssh_site' );
	}
	return site;
}

export async function listSiteAgents( id: string, connection: ( site: SshSite ) => SshConnection ) {
	const site = await host?.findSite( id );
	const agents = site && ( await readSiteAgents( site, connection ) );
	return agents ? describeSiteAgents( agents ) : null;
}

async function openSite(
	id: string,
	agentId: string,
	connection: ( site: SshSite ) => SshConnection
): Promise< SiteAgentAccess > {
	const site = await host?.findSite( id );
	const savedCard = site?.agents?.some( ( agent ) => agent.id === agentId )
		? site.agentCards?.[ agentId ]
		: undefined;
	const card =
		savedCard ??
		( site &&
			( await readSiteAgents( site, connection ) )?.find( ( agent ) => agent.id === agentId )
				?.card );
	if ( ! site || ! card ) {
		throw new RemoteSiteError(
			__( 'This site’s agent is unavailable. Connect the site again.' ),
			'ssh_agent'
		);
	}
	// On the server, not on this computer.
	const { hostname, origin, protocol } = new URL( card );
	const forward = protocol === 'http:' && isLoopbackHost( hostname );
	return {
		card,
		...( forward && { fetch: agentForward( connection( site ), origin ) } ),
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
