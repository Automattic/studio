import path from 'node:path';
import { siteIdOfCopy } from '@studio/agent/node/post-copies';
import type { Confirmation } from './confirmation';
import type { StudioAgentHost } from '@studio/agent/node/host';
import type { RemoteSite } from '@studio/agent/node/remote-hosts';
import type { SiteInfo } from '@studio/agent/node/types';

// A request works on one site: the active site, or the first site the turn
// changes when none is active, plus any site the turn creates. A change to any
// other site waits for the user's yes, once per site, and so does creating a
// site while the request already has one: a name in the request may be a
// brand for that site or a second site, and only the user can say which.

// Tools that change the local site named by `nameOrPath`.
const LOCAL_SITE_CHANGES = new Set( [
	'site_import',
	'site_pull',
	'install_taxonomy_scripts',
	'wp_cli',
] );
const FILE_CHANGES = new Set( [ 'Write', 'Edit' ] );
// WP-CLI subcommands that only read, such as `option get` or `post list`.
const WP_CLI_READS =
	/^\s*(?:wp\s+)?(?:[\w-]+\s+){0,2}(?:get|list|status|is-active|is-installed|exists|path|version|count|pluck)(?:\s|$)/;

interface SiteTarget {
	key: string;
	label: string;
	// What the call does there, when it is not plainly a change.
	does?: string;
}

// A shell command that runs WP-CLI, as `wp` or `studio wp`. WordPress writes
// to the database of each site it boots in (wp_options rows such as cron and
// transients), even for a command that only reads, and a shell command gives
// no reliable way to tell a read from a change: loops, pipes and `wp eval`.
const RUNS_WP_CLI = /(?:^|[\s;&|(`])(?:studio\s+)?wp\s/;

function localTarget( sitePath: string, name: string ): SiteTarget {
	return { key: path.resolve( sitePath ), label: `"${ name }"` };
}

function remoteTarget( site: RemoteSite, name: string ): SiteTarget {
	return { key: `${ site.host }:${ site.id }`, label: `"${ name }"` };
}

function isInside( file: string, dir: string ): boolean {
	const relative = path.relative( dir, file );
	return relative === '' || ( ! relative.startsWith( '..' ) && ! path.isAbsolute( relative ) );
}

async function targetOf(
	host: StudioAgentHost,
	toolName: string,
	params: unknown
): Promise< SiteTarget | undefined > {
	const args = ( params ?? {} ) as Record< string, unknown >;
	if ( FILE_CHANGES.has( toolName ) && typeof args.path === 'string' ) {
		const file = path.resolve( host.sitesRoot, args.path );
		const sites = await host.sites.all();
		// A post's copy in Studio's workspace is the site's, as its files are.
		const copyOf = siteIdOfCopy( file );
		const site = copyOf
			? sites.find( ( candidate ) => candidate.id === copyOf )
			: sites
					.filter( ( candidate ) => isInside( file, path.resolve( candidate.path ) ) )
					.sort( ( a, b ) => b.path.length - a.path.length )[ 0 ];
		return site ? localTarget( site.path, site.name ) : undefined;
	}
	if (
		! LOCAL_SITE_CHANGES.has( toolName ) ||
		typeof args.nameOrPath !== 'string' ||
		( toolName === 'wp_cli' && WP_CLI_READS.test( String( args.command ?? '' ) ) )
	) {
		return undefined;
	}
	try {
		const site = await host.sites.resolve( args.nameOrPath );
		return localTarget( site.path, site.name );
	} catch {
		// The tool reports the unknown site itself.
		return undefined;
	}
}

// The sites a shell command runs WP-CLI in: each site whose folder the command
// names, as a path absolute or relative to the sites' folder, or as --path.
async function shellWpCliTargets(
	host: StudioAgentHost,
	command: string
): Promise< SiteTarget[] > {
	if ( ! RUNS_WP_CLI.test( command ) ) {
		return [];
	}
	const sites = await host.sites.all();
	const named = new Map< string, SiteTarget >();
	for ( const word of command.split( /[\s;&|()'"`=]+/ ) ) {
		if ( ! word || word.includes( '$' ) ) {
			continue;
		}
		const file = path.resolve( host.sitesRoot, word );
		const site = sites
			.filter( ( candidate ) => isInside( file, path.resolve( candidate.path ) ) )
			.sort( ( a, b ) => b.path.length - a.path.length )[ 0 ];
		if ( site ) {
			named.set( path.resolve( site.path ), {
				...localTarget( site.path, site.name ),
				does: 'Run WP-CLI on',
			} );
		}
	}
	return [ ...named.values() ];
}

export class SitePin {
	private readonly allowed = new Set< string >();
	private requestSite?: SiteTarget;
	private newSitesAllowed = false;

	constructor(
		private readonly host: StudioAgentHost,
		activeSite: SiteInfo | null | undefined
	) {
		if ( activeSite?.remoteSite ) {
			this.requestSite = remoteTarget(
				{
					host: activeSite.remoteSite.split( ':' )[ 0 ],
					id: activeSite.remoteSite.slice( activeSite.remoteSite.indexOf( ':' ) + 1 ),
				},
				activeSite.name
			);
		} else if ( activeSite?.path ) {
			this.requestSite = localTarget( activeSite.path, activeSite.name );
		}
		if ( this.requestSite ) {
			this.allowed.add( this.requestSite.key );
		}
	}

	// The confirmation a change to another site needs, if any. Call `allow`
	// once the user agrees.
	async confirmationFor(
		toolName: string,
		params: unknown
	): Promise< { confirmation: Confirmation; allow: () => void } | undefined > {
		if ( toolName === 'site_create' ) {
			if ( ! this.requestSite || this.newSitesAllowed ) {
				return undefined;
			}
			const name = ( params as { name?: unknown } | undefined )?.name;
			return {
				confirmation: {
					question: `Create a new site "${ String( name ) }"? This request is about ${
						this.requestSite.label
					}.`,
					consequence: `Builds on a new site instead of ${ this.requestSite.label }.`,
				},
				allow: () => {
					this.newSitesAllowed = true;
				},
			};
		}
		// A shell command asks only once the request has a site: it may list
		// several sites, and running WP-CLI is no claim to one of them.
		if ( toolName === 'Bash' && ! this.requestSite ) {
			return undefined;
		}
		const targets =
			toolName === 'Bash'
				? await shellWpCliTargets(
						this.host,
						String( ( params as { command?: unknown } | undefined )?.command ?? '' )
				  )
				: [ await targetOf( this.host, toolName, params ) ];
		const target = targets.find(
			( candidate ) => candidate && ! this.allowed.has( candidate.key )
		);
		if ( ! target ) {
			return undefined;
		}
		if ( ! this.requestSite ) {
			this.requestSite = target;
			this.allowed.add( target.key );
			return undefined;
		}
		return {
			confirmation: {
				question: target.does
					? `${ target.does } ${ target.label }? This request is about ${ this.requestSite.label }, and WordPress writes to a site's database each time WP-CLI boots it, even for a command that only reads.`
					: `Also change ${ target.label }? This request is about ${ this.requestSite.label }.`,
				consequence: `Lets this request change ${ target.label } as well.`,
			},
			allow: () => this.allowed.add( target.key ),
		};
	}

	// The request's own local site, as an absolute path: the active one, the one
	// the turn created, or the first one it changed.
	localRequestSite(): string | undefined {
		const key = this.requestSite?.key;
		// A local site's key is its path; a remote one's names its host.
		return key && path.isAbsolute( key ) ? key : undefined;
	}

	// The local sites the request may change, as absolute paths: none until it has one.
	localSitePaths(): string[] {
		return [ ...this.allowed ].filter( ( key ) => path.isAbsolute( key ) );
	}

	// Sites the turn creates belong to the request.
	async created( siteName: string ): Promise< void > {
		try {
			const site = await this.host.sites.resolve( siteName );
			const target = localTarget( site.path, site.name );
			this.requestSite ??= target;
			this.allowed.add( target.key );
		} catch {
			// Creation failed; nothing to allow.
		}
	}
}
