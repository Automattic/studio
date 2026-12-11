import { openLiveSite } from '../../ssh/live';
import { openSiteSsh } from '../ssh-key';
import type { LiveSiteAccess } from '../../types';

/**
 * Opens a WordPress.com site on its server for one turn of a chat, as an SSH site opens, with the key
 * its turns share. Resolves to undefined when the site's plan has no SSH. Closing purges the edge
 * cache after a turn that ran WP-CLI or wrote a file, so visitors see the change.
 */
export async function openWpcomLiveSite(
	token: string,
	site: { id: number; url: string }
): Promise< LiveSiteAccess | undefined > {
	const connection = await openSiteSsh( token, site.id, { keep: true } );
	if ( ! connection ) {
		return undefined;
	}
	let live: LiveSiteAccess;
	try {
		live = await openLiveSite( connection, site.url );
	} catch ( error ) {
		await connection[ Symbol.asyncDispose ]();
		throw error;
	}
	let changed = false;
	return {
		...live,
		wpCli: ( args ) => {
			changed = true;
			return live.wpCli( args );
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
