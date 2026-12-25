import { readConfig } from '../lib/config/store';

// Resolves sites straight from the config file: use instead of `listSites` when a
// caller only needs a site's id, name, path or port, to avoid a CLI fork.

type SiteEntry = { id: string; name: string; path: string; port: number };

// Choosing a name or binding a chat needs to distinguish a failed read from an empty list.
export async function readSiteEntries(): Promise< SiteEntry[] > {
	return ( await readConfig() ).sites.map( ( { id, name, path, port } ) => ( {
		id,
		name,
		path,
		port,
	} ) );
}

function readSitesIfAvailable(): Promise< SiteEntry[] > {
	return readSiteEntries().catch( () => [] );
}

export async function readSite( siteId: string ): Promise< SiteEntry | null > {
	return ( await readSitesIfAvailable() ).find( ( site ) => site.id === siteId ) ?? null;
}

export async function readSitePath( siteId: string ): Promise< string | null > {
	return ( await readSite( siteId ) )?.path ?? null;
}

export async function readSitePaths(): Promise< string[] > {
	return ( await readSitesIfAvailable() ).map( ( site ) => site.path );
}
