import fs from 'fs';
import path from 'path';
import { updateConfig } from '@studio/common/lib/config/store';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { getSiteUrl } from 'cli/lib/cli-config/sites';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { MysqlDatabase } from 'cli/lib/mysql';

/** Where a site's pull keeps its files. */
export interface PullSession {
	sitePath: string;
	localUrl: string;
	technicalSiteDirectory: string;
	stateDirectory: string;
	/** The database a MySQL site pulls into. Others pull into their SQLite file. */
	mysql?: MysqlDatabase;
}

/**
 * Whether a file belongs to the tree a pulled site's host manages outside the docroot (on
 * WordPress.com, `/wordpress`: core and the managed plugins and themes). A pull places that tree
 * at `<site>/wordpress`, and the site's wp-content links into it; the host already has these files.
 */
export function isHostManagedPullFile( siteFolder: string, realPath: string ): boolean {
	let realSiteFolder = siteFolder;
	try {
		realSiteFolder = fs.realpathSync( siteFolder );
	} catch {
		// Compare against the path as given.
	}
	const relative = path.relative( realSiteFolder, realPath ).split( path.sep );
	return relative.length > 1 && relative[ 0 ] === 'wordpress';
}

// Each pulled site's Reprint state and runtime files, keyed by site rather than remote so they
// follow the local site. `studio delete` removes them.
function getPullTechnicalDirectory( siteId: string ): string {
	return path.join( getConfigDirectory(), 'pulls', siteId );
}

export function getPullSession( site: ConfigSite ): PullSession {
	const technicalSiteDirectory = getPullTechnicalDirectory( site.id );
	return {
		sitePath: site.path,
		localUrl: getSiteUrl( site ),
		technicalSiteDirectory,
		stateDirectory: path.join( technicalSiteDirectory, 'state' ),
	};
}

/** Updates a site's record in the config file, if the site still exists. */
export async function updateSiteRecord(
	siteId: string,
	apply: ( record: ConfigSite ) => void
): Promise< void > {
	return updateConfig( ( cliConfig ) => {
		const record = cliConfig.sites.find( ( s ) => s.id === siteId );
		if ( record ) {
			apply( record );
		}
	} );
}
