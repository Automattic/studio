import path from 'node:path';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';

/**
 * Where Studio keeps the PHP files it writes for a running site. Not the temp folder: macOS deletes
 * files there after three days, while the site still needs them for every request.
 */
export function getSiteRuntimeDirectory( siteId: string ): string {
	// Deleting a site removes this folder, so it must be one site's, not the root or elsewhere.
	if ( ! siteId || siteId !== path.basename( siteId ) || siteId === '.' || siteId === '..' ) {
		throw new Error( `Invalid site ID: ${ siteId }` );
	}
	return path.join( getConfigDirectory(), 'site-runtime', siteId );
}
