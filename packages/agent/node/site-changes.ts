import { frontPageTemplate } from './front-page-template';
import { navigationLinks } from './navigation-links';
import { OpenProblems } from './open-problems';
import { renderFailures } from './render-failures';
import { sectionLinks } from './section-links';
import { siteFingerprint } from './site-fingerprint';
import type { HostSite, StudioAgentHost } from '@studio/agent/core/host';

export type Versions = Record< string, string >;

interface ChangeReport {
	key: string;
	problem?: string;
	atTurnEnd?: boolean;
}

export interface SiteChangeSource {
	name: string;
	/** Defer expensive comparisons until the turn ends (MCP has no turn boundary). */
	checkAtTurnEnd?: boolean;
	read( sitePath: string ): Promise< Versions >;
	check(
		site: HostSite,
		before: Versions,
		after: Versions,
		host: StudioAgentHost
	): Promise< { reports: ChangeReport[] } >;
}

interface Snapshot {
	print?: string;
	versions: Map< SiteChangeSource, Versions >;
}

export interface SiteSnapshot {
	site: HostSite;
	before: Snapshot;
}

/** One registry per chat (or MCP connection); each call observes only its candidate sites. */
export class SiteChanges {
	private readonly first = new Map< string, Map< SiteChangeSource, Versions > >();
	private readonly latest = new Map< string, Snapshot >();
	private readonly changed = new Map< string, HostSite >();
	private readonly open = new OpenProblems();

	constructor(
		private readonly host: StudioAgentHost,
		private readonly sources: SiteChangeSource[] = [
			frontPageTemplate,
			sectionLinks,
			navigationLinks,
			renderFailures,
		]
	) {}

	async snapshot( sites: HostSite[] ): Promise< SiteSnapshot[] > {
		return Promise.all(
			sites.map( async ( site ) => {
				const before = await this.read( site.path );
				const first = this.first.get( site.path ) ?? new Map< SiteChangeSource, Versions >();
				for ( const [ source, versions ] of before.versions ) {
					if ( ! first.has( source ) ) {
						first.set( source, versions );
					}
				}
				this.first.set( site.path, first );
				return { site, before };
			} )
		);
	}

	private async read( sitePath: string ): Promise< Snapshot > {
		const print = await siteFingerprint( sitePath );
		const cached = this.latest.get( sitePath );
		if (
			print !== undefined &&
			cached?.print === print &&
			cached.versions.size === this.sources.length
		) {
			return cached;
		}
		const versions = new Map< SiteChangeSource, Versions >();
		await Promise.all(
			this.sources.map( async ( source ) => {
				try {
					versions.set( source, await source.read( sitePath ) );
				} catch {
					// One unreadable source must not hide findings from the others.
				}
			} )
		);
		const snapshot = { print, versions };
		this.latest.set( sitePath, snapshot );
		return snapshot;
	}

	private async check(
		source: SiteChangeSource,
		site: HostSite,
		before?: Versions,
		after?: Versions
	) {
		if ( ! before || ! after ) {
			return { reports: [] };
		}
		try {
			return await source.check( site, before, after, this.host );
		} catch {
			return { reports: [] };
		}
	}

	async settle( snapshots: SiteSnapshot[], surface: 'chat' | 'mcp' ): Promise< string[] > {
		const notes = await Promise.all(
			snapshots.map( async ( { site, before } ) => {
				const after = await this.read( site.path );
				if ( before === after ) {
					return [];
				}
				if ( surface === 'chat' ) {
					this.changed.set( site.path, site );
				}
				const checked = new Map< SiteChangeSource, ChangeReport[] >();
				const run = async ( source: SiteChangeSource ) => {
					const { reports } = await this.check(
						source,
						site,
						before.versions.get( source ),
						after.versions.get( source )
					);
					checked.set( source, reports );
				};
				await Promise.all(
					this.sources
						.filter( ( source ) => surface === 'mcp' || ! source.checkAtTurnEnd )
						.map( run )
				);
				return this.sources.flatMap( ( source ) =>
					( checked.get( source ) ?? [] ).flatMap( ( report ) =>
						report.problem && ( surface === 'mcp' || ! report.atTurnEnd ) ? [ report.problem ] : []
					)
				);
			} )
		);
		return notes.flat();
	}

	async raise( signal?: AbortSignal ): Promise< string[] > {
		const sites = [ ...this.changed.values() ];
		const found = await Promise.all(
			sites.map( async ( site ) => {
				const latest = await this.read( site.path );
				const first = this.first.get( site.path );
				return Promise.all(
					this.sources.map( async ( source ) => ( {
						source,
						...( await this.check(
							source,
							site,
							first?.get( source ),
							latest.versions.get( source )
						) ),
					} ) )
				);
			} )
		);
		if ( signal?.aborted ) {
			return [];
		}
		this.changed.clear();
		return found.flatMap( ( checks, i ) =>
			checks.flatMap( ( { source, reports } ) =>
				reports.flatMap( ( report ) => {
					const problem =
						report.atTurnEnd &&
						report.problem &&
						this.open.raise( sites[ i ], source.name, report.key, report.problem );
					return problem ? [ problem ] : [];
				} )
			)
		);
	}
}
