import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { readAgentIcon } from '../a2a';
import { RemoteSiteError } from '../errors';
import {
	formatSshAddress,
	isPhpCommand,
	parseSshAddress,
	parseSshHost,
	sitePath,
	sshHostInput,
} from './address';
import { connectAgent } from './agent';
import { sshProvider, type SshSite } from './descriptor';
import { openLiveSite } from './live';
import { pullOverSsh } from './pull';
import { pushOverSsh } from './push';
import { inSite, shellQuote, uploadWpCli, withSsh, wpJson, type SshConnection } from './shell';
import { addSshHost, listSshHosts } from './ssh-config';
import type { ResolveFrom, SitesServices } from '../types';

function connection( site: Pick< SshSite, 'id' > & Partial< SshSite > ): SshConnection {
	const target = parseSshAddress( site.id );
	const php = site.php || 'php';
	if ( ! target || ! site.contentDir || ! isPhpCommand( php ) ) {
		throw new RemoteSiteError(
			__( 'Studio doesn’t know how to reach this site. Connect it again.' ),
			'ssh_probe'
		);
	}
	return { ...target, php, contentDir: site.contentDir };
}

const PROBE = `$agents = array();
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
}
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
	agents: z.array(
		z.object( { id: z.string(), name: z.string(), card: z.string(), icon: z.string() } )
	),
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
	if ( probe.multisite ) {
		throw new RemoteSiteError(
			__( 'Studio can’t push to or pull from a multisite network yet.' ),
			'ssh_multisite'
		);
	}
	const icons = await Promise.all(
		probe.agents.map( ( { icon } ) => ( icon ? readAgentIcon( icon ) : undefined ) )
	);
	return {
		id: formatSshAddress( server ),
		name: probe.name || new URL( probe.home ).hostname,
		url: probe.home,
		...( php ? { php } : {} ),
		...( form.wpUser ? { wpUser: form.wpUser } : {} ),
		contentDir: probe.contentDir,
		...( probe.agents.length && {
			agents: probe.agents.map( ( { id, name }, index ) => ( {
				id,
				name,
				...( icons[ index ] ? { icon: icons[ index ] } : {} ),
			} ) ),
			agentCards: Object.fromEntries( probe.agents.map( ( { id, card } ) => [ id, card ] ) ),
		} ),
	};
}

export const sshSites: SitesServices< undefined, SshSite > = {
	// The connections are the sites: the user connects each one.
	list: async () => [],
	resolve: ( _config, from ) => resolve( from ),
	agent: ( _config, id, options ) => connectAgent( id, options, connection ),
	action: async ( _config, name, input ) => {
		if ( name === 'hosts' ) {
			return listSshHosts();
		}
		if ( name === 'addHost' ) {
			return addSshHost( parseForm( sshHostInput(), { port: '', key: '', ...input } ) );
		}
		throw new Error( `SSH has no ${ name } action.` );
	},
	push: ( _config, site, content, _options, onStatus, signal ) =>
		pushOverSsh( connection( site ), content, onStatus, signal ),
	pullArchive: ( _config, site, options, archive, onProgress, signal ) =>
		pullOverSsh( connection( site ), options, archive, onProgress, signal ),
	openLive: ( _config, site ) => openLiveSite( connection( site ), site.url ),
};
