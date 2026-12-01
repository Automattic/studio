import os from 'os';
import path from 'path';
import { updateConfig } from '@studio/common/lib/config/store';
import { getSiteUrl } from 'cli/lib/cli-config/sites';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { MysqlDatabase } from 'cli/lib/mysql';

/** Holds each pulled site's Reprint state and runtime files. `studio delete` removes them. */
const PULLS_ROOT = path.join( os.homedir(), '.studio', 'pulls' );

/** Where a site's pull keeps its files. */
export interface PullSession {
	sitePath: string;
	localUrl: string;
	technicalSiteDirectory: string;
	rawDirectory: string;
	stateDirectory: string;
	runtimeDirectory: string;
	runtimeBlueprintPath: string;
	// The MySQL database a site on the user's own server pulls into. Others pull into SQLite.
	mysql?: MysqlDatabase;
}

/**
 * Whether a file belongs to the tree a pulled site's host manages outside the docroot (on
 * WordPress.com, `/wordpress`: core and the managed plugins and themes). The pulled site links
 * to these files; the host already has them.
 */
export function isHostManagedPullFile( realPath: string ): boolean {
	const relative = path.relative( PULLS_ROOT, realPath ).split( path.sep );
	return relative.length > 3 && relative[ 1 ] === 'raw' && relative[ 2 ] === 'wordpress';
}

// Keyed by site rather than remote, so the files follow the local site.
function getPullTechnicalDirectory( siteId: string ): string {
	return path.join( PULLS_ROOT, siteId );
}

export function getPullSession( site: ConfigSite ): PullSession {
	const technicalSiteDirectory = getPullTechnicalDirectory( site.id );
	return {
		sitePath: site.path,
		localUrl: getSiteUrl( site ),
		technicalSiteDirectory,
		rawDirectory: path.join( technicalSiteDirectory, 'raw' ),
		stateDirectory: path.join( technicalSiteDirectory, 'state' ),
		runtimeDirectory: path.join( technicalSiteDirectory, 'runtime' ),
		runtimeBlueprintPath: path.join( technicalSiteDirectory, 'runtime', 'blueprint.json' ),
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
