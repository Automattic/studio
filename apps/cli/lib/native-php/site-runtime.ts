import path from 'node:path';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { canonicalizePath } from './open-basedir';

/**
 * Where Studio keeps the PHP files it writes for a running site. Not the temp folder: macOS deletes
 * files there after three days, while the site still needs them for every request.
 */
export function getSiteRuntimeDirectory( siteId: string ): string {
	// Deleting a site removes this folder, so it must be one site's, not the root or elsewhere.
	if ( ! siteId || siteId !== path.basename( siteId ) || siteId === '.' || siteId === '..' ) {
		throw new Error( `Invalid site ID: ${ siteId }` );
	}
	// PHP can't read the `~` of an 8.3 short name in its settings; see getFullyResolvedTmpDirPath.
	const configDirectory =
		process.platform === 'win32' ? canonicalizePath( getConfigDirectory() ) : getConfigDirectory();
	return path.join( configDirectory, 'site-runtime', siteId );
}

/**
 * Where a site on Windows lists the PHP files it loaded, one file per kind of request, in the
 * order a start and the pages opened after it need them.
 */
export function getLoadedFilesListPaths( siteId: string ) {
	const directory = getSiteRuntimeDirectory( siteId );
	return {
		start: path.join( directory, 'loaded-files-start.txt' ),
		home: path.join( directory, 'loaded-files-home.txt' ),
		dashboard: path.join( directory, 'loaded-files-dashboard.txt' ),
	};
}

/** The index of the ZIP a site on Windows starts from; see `php/packed-files.php`. */
export function getPackedFilesIndexPath( siteId: string ): string {
	return path.join( getSiteRuntimeDirectory( siteId ), 'packed-files.json' );
}
