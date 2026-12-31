import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HostSite, StudioAgentHost } from '@studio/agent/core/host';
import type { SiteAccess } from '@studio/agent/core/site-access';

// A Studio site on this computer, as the tools that change it reach it.
export function localSite( host: StudioAgentHost, site: HostSite ): SiteAccess {
	const resolve = ( file: string ) => path.resolve( site.path, file );
	return {
		path: site.path,
		url: site.url,
		files: {
			read: ( file ) => readFile( resolve( file ) ),
			write: async ( file, content ) => {
				await mkdir( path.dirname( resolve( file ) ), { recursive: true } );
				await writeFile( resolve( file ), content );
			},
			remove: ( file ) => rm( resolve( file ), { force: true } ),
			mkdir: async ( folder ) => void ( await mkdir( resolve( folder ), { recursive: true } ) ),
			type: async ( file ) => {
				const stats = await stat( resolve( file ) ).catch( () => undefined );
				return stats && ( stats.isDirectory() ? 'directory' : 'file' );
			},
		},
		withDraft: async ( content, run ) => {
			const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-post-' ) );
			try {
				const file = path.join( dir, 'post.html' );
				await writeFile( file, content );
				return await run( file );
			} finally {
				await rm( dir, { recursive: true, force: true } );
			}
		},
		resolve,
		wpCli: ( args, signal ) => host.sites.wpCli( site, args, signal ),
		isRunning: () => host.sites.isRunning( site ),
		signIn: true,
		siteCertificate: true,
	};
}
