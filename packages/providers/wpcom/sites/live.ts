import { RemoteSiteError } from '../../errors';
import { openLiveSite } from '../../ssh/live';
import { openSiteSsh } from '../ssh-key';
import type { LiveSiteAccess, LiveSiteOpenOptions } from '../../types';

/**
 * Opens a WordPress.com site on its server for one turn of a chat, as an SSH site opens, with the key
 * its turns share. Resolves to undefined when the site's plan has no SSH. Closing purges the edge
 * cache after a turn that ran WP-CLI or wrote a file, so visitors see the change.
 */
export async function openWpcomLiveSite(
	token: string,
	site: { id: number; url: string },
	options?: LiveSiteOpenOptions
): Promise< LiveSiteAccess | undefined > {
	const connection = await openSiteSsh( token, site.id );
	if ( ! connection ) {
		return undefined;
	}
	let live: LiveSiteAccess;
	try {
		// WordPress.com now and then drops a connection as it opens: the second one holds.
		live = await openLiveSite( connection, site.url, options ).catch( ( error ) => {
			if ( error instanceof RemoteSiteError && error.code === 'ssh_connect' ) {
				return openLiveSite( connection, site.url, options );
			}
			throw error;
		} );
	} catch ( error ) {
		await connection[ Symbol.asyncDispose ]();
		throw error;
	}
	let changed = false;
	return {
		...live,
		wpCli: ( args, io ) => {
			changed = true;
			return live.wpCli( args, io );
		},
		files: {
			...live.files,
			write: ( file, content ) => {
				changed = true;
				return live.files.write( file, content );
			},
		},
		close: async () => {
			try {
				if ( changed ) {
					await live.wpCli( [ 'edge-cache', 'purge', '--domain', '--yes' ] );
				}
			} finally {
				await live.close();
				await connection[ Symbol.asyncDispose ]();
			}
		},
	};
}
