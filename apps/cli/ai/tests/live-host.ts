import path from 'path';
import { cliAgentHost, runAgentWpCli } from 'cli/ai/host';
import { resolveWpCliProcess, runLoadedWpCli } from 'cli/commands/wp';
import type { HostSite, StudioAgentHost } from '@studio/agent/node';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// A WordPress install a test made, as the site of the CLI's own host: WP-CLI
// runs on it as it does on a registered site.
export function liveSite( root: string, name = 'Live Site', id = path.basename( root ) ): HostSite {
	return { id, name, path: root, url: 'http://localhost:8881', phpVersion: '8.3' };
}

// The host of the sites given, or, given none, of any folder as a site.
export function liveHost( ...sites: HostSite[] ): StudioAgentHost {
	const byFolder = ( folder: string ) =>
		sites.length
			? sites.find( ( site ) => path.resolve( site.path ) === path.resolve( folder ) )
			: liveSite( folder, 'Site' );
	return {
		...cliAgentHost,
		sites: {
			...cliAgentHost.sites,
			resolve: async ( nameOrPath ) =>
				sites.find( ( site ) => site.name === nameOrPath ) ??
				byFolder( nameOrPath ) ??
				Promise.reject( new Error( `No site ${ nameOrPath }` ) ),
			findByFolder: async ( folder ) => byFolder( folder ),
			all: async () => sites,
			wpCliProcess: ( cwd, argv, env ) =>
				resolveWpCliProcess( cwd, argv, env, async ( folder ) => {
					const site = byFolder( folder );
					return site
						? ( site as unknown as ConfigSite )
						: Promise.reject( new Error( `No site at ${ folder }` ) );
				} ),
			wpCli: ( site, args ) => runAgentWpCli( site as unknown as ConfigSite, args ),
			wpCliLoaded: ( cwd, argv, env ) =>
				runLoadedWpCli( cwd, argv, env, async ( folder ) => {
					const site = byFolder( folder );
					return site
						? ( site as unknown as ConfigSite )
						: Promise.reject( new Error( `No site at ${ folder }` ) );
				} ),
		},
	};
}
