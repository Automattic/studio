/**
 * What a call changed on the sites, checked where WordPress reads it, not on
 * the way there: content reaches a post by WP-CLI, `wp eval`, REST or an
 * import, and a theme's files by any tool or script.
 *
 * Surfaces take a snapshot before a call and settle after it, so what a call
 * changed is reported on that call's result. Each source reads one kind of
 * thing WordPress reads, as versions a check compares.
 */
import { adminCapabilities } from '@studio/agent/node/admin-capabilities';
import { blockEditorScripts } from '@studio/agent/node/block-editor-scripts';
import { renderedBlocks } from '@studio/agent/node/block-render-check';
import { blockTheme } from '@studio/agent/node/block-theme';
import { childThemeCopies } from '@studio/agent/node/child-theme-copies';
import { globalStylesFlag } from '@studio/agent/node/global-styles-flag';
import { headerMenuChanges } from '@studio/agent/node/header-menu';
import { inlineBlockClasses } from '@studio/agent/node/inline-block-classes';
import { jetpackModules } from '@studio/agent/node/jetpack-modules';
import { linksToNowhereChanges } from '@studio/agent/node/links-to-nowhere';
import { postContentChanges } from '@studio/agent/node/post-content-check';
import { postCopies } from '@studio/agent/node/post-copies';
import { renamedSlugs } from '@studio/agent/node/renamed-slugs';
import { resolvedStyles } from '@studio/agent/node/resolved-styles';
import { sectionLinks } from '@studio/agent/node/section-links';
import { siteFileWrites } from '@studio/agent/node/site-file-writes';
import { siteFingerprint } from '@studio/agent/node/site-fingerprint';
import { siteSettingsCopy } from '@studio/agent/node/site-settings-copy';
import { templatePartAreas } from '@studio/agent/node/template-part-areas';
import { themeErrors } from '@studio/agent/node/theme-errors';
import { updatableThemeChanges } from '@studio/agent/node/theme-file-changes';
import { themeStylesheet } from '@studio/agent/node/theme-stylesheet';
import type { OpenProblems } from '@studio/agent/node/open-problems';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

/** Each thing's version on a site, by key. */
export type Versions = Record< string, string >;

/**
 * What a change means: a line for the result, the problem it leaves, if any,
 * and the file it wrote, for the write notes. A problem the calls of a turn
 * pass through, as a theme being written does, is raised only if it is still
 * open at the end of the turn.
 */
export interface ChangeReport {
	key: string;
	summary?: string;
	problem?: string;
	atTurnEnd?: boolean;
	written?: string;
	// The post it is about, by ID, when it is about one.
	post?: number | string;
}

/** What the calls since the last check changed. */
export interface SettledChanges {
	summaries: string[];
	problems: string[];
	written: string[];
}

export const NO_CHANGES: SettledChanges = { summaries: [], problems: [], written: [] };

export interface SiteChangeSource {
	name: string;
	/**
	 * The check saves to the site, as a fix it makes is saved. The checks that
	 * save run one at a time, in order, and the others then together, on the
	 * site the saves leave.
	 */
	saves?: boolean;
	/**
	 * The read boots WordPress, which saves to the site as it loads (as
	 * WP_Theme::get_block_patterns() caches a theme's pattern files in a
	 * transient), so it reads only the request's sites, never the user's others.
	 */
	bootsWordPress?: boolean;
	/**
	 * The check of a call that wrote `file` moves, deletes or rewrites it, so
	 * that call's result waits for its checks: the agent's next call would
	 * otherwise reach for the file where the call left it.
	 */
	rewritesWrite?( file: string ): boolean;
	/** The folders outside the site its read reads, which the site's fingerprint covers. */
	folders?( sitePath: string, host: StudioAgentHost ): Promise< string[] >;
	/**
	 * The versions on a site now; the last ones read let a source reuse work.
	 * `host` is the app the agent runs in, for what Studio knows of the site;
	 * `created` when the session made the site, which had nothing of the user's.
	 */
	read(
		sitePath: string,
		last: Versions | undefined,
		host: StudioAgentHost,
		created?: boolean
	): Promise< Versions >;
	/** The changes from `before` to `after`, and the versions the next call is compared with. */
	check(
		site: HostSite,
		before: Versions,
		after: Versions,
		host: StudioAgentHost
	): Promise< { reports: ChangeReport[]; next?: Versions } >;
}

const SITE_CHANGE_SOURCES: SiteChangeSource[] = [
	// First, so the other checks read the Global Styles WordPress applies.
	globalStylesFlag,
	// Before the blocks are rendered, so a Jetpack block renders with its module.
	jetpackModules,
	// Before the posts, so a copy saved to its post is checked as the post.
	postCopies,
	// After the checks that save Global Styles, so it states the styles they leave.
	resolvedStyles,
	// After the posts, so a page a new copy published can be the homepage.
	siteSettingsCopy,
	postContentChanges,
	renamedSlugs,
	renderedBlocks,
	sectionLinks,
	linksToNowhereChanges,
	headerMenuChanges,
	updatableThemeChanges,
	childThemeCopies,
	blockTheme,
	themeErrors,
	templatePartAreas,
	themeStylesheet,
	siteFileWrites,
	adminCapabilities,
	blockEditorScripts,
	inlineBlockClasses,
];

export class SiteChanges {
	private readonly snapshots = new Map< string, Versions >();
	private snapshotting?: Promise< void >;
	// The calls begun whose changes are not settled yet.
	private unsettled = 0;
	// The snapshot taken as the last call's checks finished, while it still stands.
	private fresh = false;
	// Counts what makes a snapshot stale, so one read across it is not taken as fresh.
	private generation = 0;
	private closing?: Promise< void >;
	// The longest each source's read or check took on a site, since they were last taken.
	private sourceMs: Record< string, number > = {};
	// Checks run one call's changes at a time: a check that saves would meet another's.
	private settling: Promise< unknown > = Promise.resolve();
	// The sites the session made.
	private readonly made = new Set< string >();
	// By site, its fingerprint (site-fingerprint.ts) as its snapshot was taken.
	private readonly fingerprints = new Map< string, string >();

	constructor(
		private readonly host: StudioAgentHost,
		private readonly open?: OpenProblems,
		private readonly sites: () => Promise< HostSite[] > = () => host.sites.all(),
		private readonly sources: SiteChangeSource[] = SITE_CHANGE_SOURCES,
		// Whether a site is the request's: until a request has one, Studio reads every site.
		private readonly isRequestSite: ( sitePath: string ) => boolean = () => true
	) {}

	private readsOn( source: SiteChangeSource, site: HostSite ): boolean {
		return ! source.bootsWordPress || this.isRequestSite( site.path );
	}

	/**
	 * The site's fingerprint now, and whether it is the one kept with its
	 * snapshot, every source's snapshot there: then nothing a source reads
	 * changed, and its versions and checks would be the snapshot's again.
	 */
	private async unchanged( site: HostSite ): Promise< { print?: string; same: boolean } > {
		const print = await this.timed( 'fingerprint', () => this.fingerprint( site ) );
		const same =
			print !== undefined &&
			this.fingerprints.get( site.path ) === print &&
			this.sources.every(
				( source ) =>
					! this.readsOn( source, site ) || this.snapshots.has( `${ source.name } ${ site.path }` )
			);
		return { print, same };
	}

	private async fingerprint( site: HostSite ): Promise< string | undefined > {
		const folders = await Promise.all(
			this.sources.map( ( source ) => source.folders?.( site.path, this.host ) ?? [] )
		);
		return siteFingerprint( site.path, folders.flat() );
	}

	private keepFingerprint( site: HostSite, print: string | undefined ): void {
		if ( print ) {
			this.fingerprints.set( site.path, print );
		} else {
			this.fingerprints.delete( site.path );
		}
	}

	/**
	 * Records each site it checks as it is now. Calls the model makes at once
	 * share one snapshot, as they start from the same sites.
	 */
	snapshot(): Promise< void > {
		this.snapshotting ??= this.read().finally( () => {
			this.snapshotting = undefined;
		} );
		return this.snapshotting;
	}

	/**
	 * Before a call: the sites as they are, unless the snapshot taken as the
	 * last call's checks finished still stands, as the agent thought. Each
	 * call begun is settled.
	 */
	async begin(): Promise< void > {
		// A call not settled yet compares with the snapshot taken before it:
		// reading the sites again would take its changes as they were before.
		const alone = this.unsettled++ === 0;
		await this.closing;
		if ( alone && ! this.fresh ) {
			await this.snapshot();
		} else {
			await this.snapshotting;
		}
	}

	/**
	 * After a call's checks, which save their fixes, and with every call settled:
	 * the snapshot the next call starts from, taken while the agent thinks.
	 */
	afterChecks(): void {
		if ( this.unsettled || this.closing ) {
			return;
		}
		const generation = this.generation;
		this.closing = this.snapshot()
			.then(
				() => {
					this.fresh = generation === this.generation;
				},
				() => undefined
			)
			.finally( () => {
				this.closing = undefined;
			} );
	}

	/** The longest each source's read or check took on a site since the last take, for a profile. */
	takeSourceMs(): Record< string, number > {
		const taken = this.sourceMs;
		this.sourceMs = {};
		return taken;
	}

	private async timed< T >( stage: string, run: () => Promise< T > ): Promise< T > {
		const from = Date.now();
		try {
			return await run();
		} finally {
			this.sourceMs[ stage ] = Math.max( this.sourceMs[ stage ] ?? 0, Date.now() - from );
		}
	}

	/** Whether a check of the call that wrote `file` moves, deletes or rewrites it (see SiteChangeSource). */
	rewritesWrite( file: string ): boolean {
		return this.sources.some( ( source ) => source.rewritesWrite?.( file ) );
	}

	/** The session made the site at `sitePath`: nothing on it is the user's. */
	created( sitePath: string ): void {
		this.made.add( sitePath );
	}

	/** Studio changed a site outside a call, as a fix or a background write: the next call snapshots. */
	stale(): void {
		this.generation++;
		this.fresh = false;
	}

	private async read(): Promise< void > {
		await Promise.all(
			( await this.sites() ).map( async ( site ) => {
				if ( ( await this.unchanged( site ) ).same ) {
					return;
				}
				const generation = this.generation;
				const open = this.open;
				// Its checks boot WordPress, as a source's read may.
				if ( open && this.isRequestSite( site.path ) ) {
					await this.timed( 'open problems', () => open.see( site.path ) );
				}
				await Promise.all(
					this.sources
						.filter( ( source ) => this.readsOn( source, site ) )
						.map( async ( source ) => {
							const key = `${ source.name } ${ site.path }`;
							this.snapshots.set(
								key,
								await this.timed( `read ${ source.name }`, () =>
									source.read(
										site.path,
										this.snapshots.get( key ),
										this.host,
										this.made.has( site.path )
									)
								)
							);
						} )
				);
				// Taken after the reads, as WordPress saves to the site as a read boots
				// it; a change Studio made meanwhile leaves none to compare with.
				this.keepFingerprint(
					site,
					generation === this.generation ? await this.fingerprint( site ) : undefined
				);
			} )
		);
	}

	/**
	 * Checks what changed since the snapshot, and snapshots it. `elsewhere`
	 * takes a report to another agent than the one whose call this settles,
	 * as one about a page a subagent is writing, and the result leaves it out.
	 */
	settle(
		elsewhere: ( site: HostSite, report: ChangeReport ) => boolean = () => false
	): Promise< SettledChanges > {
		const settled = this.settling
			.then( () => this.settleNow( elsewhere ) )
			.finally( () => {
				this.unsettled = Math.max( 0, this.unsettled - 1 );
			} );
		this.settling = settled.catch( () => undefined );
		return settled;
	}

	private async settleNow(
		elsewhere: ( site: HostSite, report: ChangeReport ) => boolean
	): Promise< SettledChanges > {
		this.stale();
		const sites = await this.sites();
		const reports = await Promise.all( sites.map( ( site ) => this.settleSite( site ) ) );
		const summaries: string[] = [];
		const problems: string[] = [];
		const written: string[] = [];
		// Reported by site and source, in their order, however the checks interleave.
		sites.forEach( ( site, i ) => {
			for ( const report of reports[ i ].flat() ) {
				// A report on a post is on what a call changed in it.
				this.open?.record(
					site.path,
					`${ site.path }#${ report.key }`,
					report.problem,
					report.post !== undefined
				);
				if ( elsewhere( site, report ) ) {
					continue;
				}
				if ( report.summary ) {
					summaries.push( report.summary );
				}
				if ( report.problem && ! report.atTurnEnd ) {
					problems.push( report.problem );
				}
				if ( report.written ) {
					written.push( report.written );
				}
			}
		} );
		return { summaries, problems, written };
	}

	// Each source's reports on a site, in the sources' order.
	private async settleSite( site: HostSite ): Promise< ChangeReport[][] > {
		const { print, same } = await this.unchanged( site );
		if ( same ) {
			return this.sources.map( () => [] );
		}
		// A source's reports, and the snapshot it leaves, set once kept.
		const settleSource = async (
			source: SiteChangeSource
		): Promise< { reports: ChangeReport[]; keep: () => void } > => {
			if ( ! this.readsOn( source, site ) ) {
				return { reports: [], keep: () => undefined };
			}
			const key = `${ source.name } ${ site.path }`;
			const before = this.snapshots.get( key );
			const after = await this.timed( `read ${ source.name }`, () =>
				source.read( site.path, before, this.host, this.made.has( site.path ) )
			);
			// A site first seen now has no changes yet.
			const { reports, next } = before
				? await this.timed( `check ${ source.name }`, () =>
						source.check( site, before, after, this.host )
				  )
				: { reports: [], next: undefined };
			return { reports, keep: () => this.snapshots.set( key, next ?? after ) };
		};
		const settleAll = ( sources: SiteChangeSource[] ) =>
			Promise.all(
				sources.map( async ( source ) => {
					const settled = await settleSource( source );
					settled.keep();
					reports.set( source, settled.reports );
				} )
			);
		const reports = new Map< SiteChangeSource, ChangeReport[] >();
		const reading = this.sources.filter( ( source ) => ! source.saves );
		// The sources that only read are checked while those that save run, one
		// after another: their checks hold when the saves left the site as it was
		// (its fingerprint), as they mostly do, and run again on it when not.
		const early =
			print === undefined
				? undefined
				: Promise.all( reading.map( ( source ) => settleSource( source ) ) );
		early?.catch( () => undefined );
		for ( const source of this.sources.filter( ( source ) => source.saves ) ) {
			const settled = await settleSource( source );
			settled.keep();
			reports.set( source, settled.reports );
		}
		const unsaved = print !== undefined && ( await this.fingerprint( site ) ) === print;
		const checked = await early?.catch( () => undefined );
		if ( unsaved && checked ) {
			checked.forEach( ( settled, i ) => {
				settled.keep();
				reports.set( reading[ i ], settled.reports );
			} );
		} else {
			await settleAll( reading );
		}
		// Taken before the checks, so the snapshot after them reads what their fixes saved.
		this.keepFingerprint( site, print );
		return this.sources.map( ( source ) => reports.get( source ) ?? [] );
	}
}
