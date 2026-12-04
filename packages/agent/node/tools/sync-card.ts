import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { parseRemoteSite } from '@studio/providers';
import type { HostRemoteSite, HostSite, StudioAgentHost } from '@studio/agent/node/host';

// The local site's connection a push or pull names, by its ID or its URL, if it
// names one.
export async function findConnectedSite(
	host: StudioAgentHost,
	site: HostSite,
	remoteSite: string
): Promise< HostRemoteSite | undefined > {
	const { provider, identifier = '' } = parseRemoteSite( remoteSite );
	return ( await host.sync.connectedSites( site ) ).find(
		( candidate ) =>
			candidate.provider === provider &&
			( String( candidate.site.id ) === identifier ||
				normalizeHostname( candidate.site.url ) === normalizeHostname( identifier ) )
	);
}

// What comma-separated sync options select, in terms that hold for every
// provider: the database, and files in `wp-content`. Which files an option
// covers, and whether a provider merges them, differs, so any option other
// than `sqls` counts as files. `selection` is the options as given, or nothing
// for the whole site.
export function describeSyncOptions( options: string ): {
	database: boolean;
	files: boolean;
	selection?: string;
} {
	const selected = options.split( ',' ).map( ( option ) => option.trim() );
	if ( selected.includes( 'all' ) ) {
		return { database: true, files: true };
	}
	return {
		database: selected.includes( 'sqls' ),
		files: selected.some( ( option ) => option !== 'sqls' ),
		selection: selected.join( ', ' ),
	};
}
