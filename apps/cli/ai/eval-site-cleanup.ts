import { realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { runCommand as runDeleteSiteCommand } from 'cli/commands/site/delete';
import { Logger } from 'cli/logger';

export async function deleteEvalSite( sitePath: string, sitesRoot: string ): Promise< void > {
	const absolutePath = path.resolve( sitePath );
	// Resolve symlinks before deciding whether this path belongs to the case.
	const resolvedPath = await realpath( absolutePath ).catch( ( error: unknown ) => {
		if ( isErrnoException( error ) && error.code === 'ENOENT' ) return undefined;
		throw error;
	} );
	const relative = path.relative( await realpath( sitesRoot ), resolvedPath ?? absolutePath );
	if (
		! relative ||
		relative === '..' ||
		relative.startsWith( `..${ path.sep }` ) ||
		path.isAbsolute( relative )
	) {
		throw new Error( 'The eval site is outside the disposable sites root' );
	}

	const { sites } = await readConfig();
	const site = sites.find( ( candidate ) => path.resolve( candidate.path ) === absolutePath );
	if ( site ) {
		await runDeleteSiteCommand( site.id, false, new Logger() );
	}
	// A failed setup can leave a directory without ever registering a site.
	if ( resolvedPath ) {
		await rm( absolutePath, { recursive: true, force: true } );
	}
	if ( site?.technicalSiteDirectory ) {
		await rm( site.technicalSiteDirectory, { recursive: true, force: true } );
	}
}
