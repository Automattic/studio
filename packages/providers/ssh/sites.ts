import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { getConversation, listConversations } from '../a2a';
import { describeSiteAgents, SITE_AGENTS_PHP, siteAgentsSchema } from '../site-agent';
import { RemoteSiteError } from '../errors';
import { runSiteAbility } from '../site-abilities';
import { isSiteInviteAction, runSiteInviteAction } from '../site-invites';
import { isSiteApprovalAction } from '../site-approvals';
import { isLoopbackHost } from '../loopback';
import { openSiteFile } from '../site-file-read';
import { runAgentRestAbility } from '../site-file-upload';
import { isSiteConversationAction, runSiteConversationAction } from '../site-conversation-actions';
import {
	formatSshAddress,
	isPhpCommand,
	parseSshAddress,
	parseSshHost,
	sitePath,
	sshHostInput,
} from './address';
import { agentForward } from './agent-forward';
import { connectAgent, findSshSite, listSiteAgents, resolveAgentEndpoint, runPhp } from './agent';
import { listSshCheckpoints, restoreSshCheckpoint, validateCheckpointId } from './checkpoints';
import { sshProvider, type SshSite } from './descriptor';
import { openLiveSite } from './live';
import { fetchLiveChangesOverSsh } from './live-changes';
import { pullOverSsh } from './pull';
import { pushOverSsh } from './push';
import {
	inSite,
	keepSsh,
	shellQuote,
	uploadWpCli,
	withSsh,
	wpJson,
	type SshConnection,
} from './shell';
import { addSshHost, listSshHosts } from './ssh-config';
import type { ResolveFrom, SitesServices } from '../types';

export function connection( site: Pick< SshSite, 'id' > & Partial< SshSite > ): SshConnection {
	const target = parseSshAddress( site.id );
	const php = site.php || 'php';
	if ( ! target || ! site.contentDir || ! isPhpCommand( php ) ) {
		throw new RemoteSiteError(
			__( 'Studio doesn’t know how to reach this site. Connect it again.' ),
			'ssh_probe'
		);
	}
	return { ...target, php, contentDir: site.contentDir, multisite: site.multisite };
}

const PROBE = `${ SITE_AGENTS_PHP }
echo json_encode( array(
	'home' => home_url(),
	'name' => wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ),
	'contentDir' => WP_CONTENT_DIR,
	'multisite' => is_multisite(),
	'agents' => $agents,
) );`;

const probeSchema = z.object( {
	home: z.url( { protocol: /^https?$/ } ),
	name: z.string(),
	contentDir: z.string(),
	multisite: z.boolean(),
	agents: siteAgentsSchema,
} );

function parseForm< Schema extends z.ZodType >(
	schema: Schema,
	input: unknown
): z.infer< Schema > {
	const form = schema.safeParse( input );
	if ( ! form.success ) {
		throw new RemoteSiteError( form.error.issues[ 0 ].message, 'ssh_address' );
	}
	return form.data;
}

// The form's values for a site's address.
function addressValues( id: string ): Record< string, string > {
	const address = parseSshAddress( id );
	if ( ! address ) {
		return { host: id };
	}
	const { destination, port, path } = address;
	return { host: port ? `${ destination }:${ port }` : destination, path };
}

async function resolve( from: ResolveFrom ): Promise< SshSite > {
	const values = {
		host: '',
		path: '',
		php: '',
		...( 'id' in from ? addressValues( from.id ) : from.input ),
	};
	const form = parseForm( sshProvider.sites!.connect!.input(), values );
	const server = { ...parseSshHost( form.host )!, path: sitePath( form.path ) };
	const php = form.php.trim();
	const output = await withSsh(
		server,
		async ( ssh ) => {
			const site = { ...server, php: php || 'php' };
			const wpCli = await uploadWpCli( ssh, site );
			return ssh.run(
				`${ inSite( site, wpCli, { loadSite: true } ) }\nstudio_wp eval ${ shellQuote( PROBE ) }`
			);
		},
		{ acceptNewHostKey: true }
	);
	const result = probeSchema.safeParse( wpJson( output ) );
	if ( ! result.success ) {
		throw new RemoteSiteError(
			sprintf( __( 'Could not read the WordPress site in %s.' ), server.path ),
			'ssh_probe'
		);
	}
	const probe = result.data;
	const agents = await describeSiteAgents( probe.agents );
	return {
		id: formatSshAddress( server ),
		name: probe.name || new URL( probe.home ).hostname,
		url: probe.home,
		...( php ? { php } : {} ),
		...( form.wpUser ? { wpUser: form.wpUser } : {} ),
		contentDir: probe.contentDir,
		...( probe.multisite && { multisite: true as const } ),
		...( agents.length && {
			agents,
			agentCards: Object.fromEntries( probe.agents.map( ( { id, card } ) => [ id, card ] ) ),
		} ),
	};
}

// A loopback address is the server's own, so its files come through SSH.
async function openFile( id: string, url: string ) {
	const site = await findSshSite( id );
	const { hostname, origin, protocol } = new URL( site.url );
	if ( ! isLoopbackHost( hostname ) ) {
		return openSiteFile( url, origin );
	}
	const target = connection( site );
	return openSiteFile( url, origin, async ( ...request ) => {
		if ( protocol !== 'http:' ) throw new Error( 'SSH forwards only plain HTTP.' );
		await keepSsh( target );
		return agentForward( target, origin )( ...request );
	} );
}

export const sshSites: SitesServices< undefined, SshSite > = {
	// The connections are the sites: the user connects each one.
	list: async () => [],
	openFile: ( _config, id, url ) => openFile( id, url ),
	resolve: ( _config, from ) => resolve( from ),
	agent: ( _config, id, options ) => connectAgent( id, options, connection ),
	conversations: {
		agents: ( _config, id ) => listSiteAgents( id, connection ),
		list: async ( _config, id, agentId ) =>
			listConversations( await resolveAgentEndpoint( id, agentId, connection ) ),
		get: async ( _config, id, agentId, conversationId ) =>
			getConversation( await resolveAgentEndpoint( id, agentId, connection ), conversationId ),
	},
	action: async ( _config, name, input, site ) => {
		if ( name === 'hosts' ) {
			return listSshHosts();
		}
		if ( name === 'addHost' ) {
			return addSshHost( parseForm( sshHostInput(), { port: '', key: '', ...input } ) );
		}
		if ( site ) {
			// The site takes a decision only from someone signed in, which WP-CLI isn't.
			if ( name === 'uploadConversationFile' || isSiteApprovalAction( name ) ) {
				const agentId = input.agentId || site.agents?.[ 0 ]?.id;
				if ( ! agentId )
					throw new RemoteSiteError( __( 'This site’s agent is unavailable.' ), 'ssh_agent' );
				return runSiteConversationAction( name, input, async ( ability, values ) =>
					runAgentRestAbility(
						await resolveAgentEndpoint( site.id, agentId, connection ),
						ability,
						values
					)
				);
			}
			const run = ( php: string ) =>
				runPhp( connection( site ), site.url, php, site.wpUser?.trim() ?? '' );
			if ( isSiteInviteAction( name ) ) return runSiteInviteAction( name, input, run );
			if ( isSiteConversationAction( name ) )
				return runSiteConversationAction( name, input, ( ability, abilityInput ) =>
					runSiteAbility( ability, abilityInput, run )
				);
		}
		throw new Error( `SSH has no ${ name } action.` );
	},
	checkpoints: {
		validateId: validateCheckpointId,
		list: ( _config, site ) => listSshCheckpoints( connection( site ) ),
		restore: ( _config, site, id, confirm ) =>
			restoreSshCheckpoint( connection( site ), id, confirm ),
	},
	push: ( _config, site, content, _options, onStatus, signal ) =>
		pushOverSsh( connection( site ), content, onStatus, signal ),
	liveChanges: ( _config, site, since ) => fetchLiveChangesOverSsh( connection( site ), since ),
	pullArchive: ( _config, site, options, archive, onProgress, signal ) =>
		pullOverSsh( connection( site ), options, archive, onProgress, signal ),
	openLive: ( _config, site, options ) => openLiveSite( connection( site ), site.url, options ),
};
