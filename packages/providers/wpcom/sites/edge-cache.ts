import type { LiveSiteAccess } from '../../types';

// Closing purges the edge cache after a turn that ran WP-CLI or wrote a file, so visitors see the
// change.
export function purgeEdgeCacheOnClose( live: LiveSiteAccess ): LiveSiteAccess {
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
			}
		},
	};
}
