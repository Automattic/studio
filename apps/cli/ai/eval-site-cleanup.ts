import { realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { runCommand as runDeleteSiteCommand } from 'cli/commands/site/delete';
import { Logger } from 'cli/logger';

function isWithinRoot( sitesRoot: string, sitePath: string ): boolean {
	const relative = path.relative( sitesRoot, sitePath );
	return (
		relative !== '..' && ! relative.startsWith( `..${ path.sep }` ) && ! path.isAbsolute( relative )
	);
}

// sitesRoot must be the fresh, canonical directory allocated by the eval entry.
export async function cleanupEvalSites(
	sitesRoot: string,
	configOnlySiteId?: string
): Promise< void > {
	try {
		const { sites } = await readConfig();
		for ( const site of sites ) {
			if ( site.id === configOnlySiteId || ! isWithinRoot( sitesRoot, site.path ) ) continue;
			try {
				const resolvedPath = await realpath( site.path ).catch( ( error: unknown ) => {
					if ( isErrnoException( error ) && error.code === 'ENOENT' ) return site.path;
					throw error;
				} );
				if ( isWithinRoot( sitesRoot, resolvedPath ) ) {
					await runDeleteSiteCommand( site.id, false, new Logger() );
				}
			} catch ( error ) {
				console.warn( `[eval-runner] could not unregister ${ site.path }:`, error );
			}
		}
	} finally {
		// Removing only the root also handles partial creates and never follows a
		// site's symlink or a technical directory pointer out of this case.
		await rm( sitesRoot, { recursive: true, force: true } );
	}
}
