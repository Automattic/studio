import path from 'node:path';
import { getConfigDirectory } from '../lib/well-known-paths';

// The path of `name` as an entry directly in `directory`, or null when `name` is
// empty, `.`, `..` or has more than one segment. CodeQL takes this `startsWith`
// check on the resolved path as a path-injection barrier, which `confineToRoot`'s
// `=== root ||` form is not.
export function resolveEmailEntry( directory: string, name: string ): string | null {
	const entry = path.resolve( directory, name );
	if ( ! entry.startsWith( directory + path.sep ) || path.dirname( entry ) !== directory ) {
		return null;
	}
	return entry;
}

// Under Studio's own directory rather than the site's, so a site's email is never
// committed, pushed or synced with its files.
export function getSiteEmailDirectory( siteId: string ): string {
	// Deleting a site removes this folder, so it must be one site's, not the root or elsewhere.
	const directory = resolveEmailEntry( path.resolve( getConfigDirectory(), 'email' ), siteId );
	if ( ! directory ) {
		throw new Error( `Invalid site ID: ${ siteId }` );
	}
	return directory;
}
