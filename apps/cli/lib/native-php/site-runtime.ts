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
