/**
 * Studio renders the pages a session's calls changed, as a visitor's browser
 * loads them at desktop and mobile, and states what it found: what is broken
 * on them, or that nothing is. An agent that would otherwise screenshot each
 * page at each viewport to learn whether it works, and again after each fix,
 * hears it on its next call.
 *
 * A call that changes what a site renders (its theme's files, its posts, the
 * options that choose them) starts a render of the site's front page and
 * published pages in the background; a render a later change makes stale is
 * dropped, and the site is rendered again. What the site had as Studio first
 * saw it is the user's site as it was, not the session's to raise, as
 * OpenProblems keeps a site's problems as first seen.
 */
import { createHash } from 'crypto';
import { readdir, stat } from 'fs/promises';
import path from 'path';
import { readVersions } from '@studio/agent/node/post-content-check';
import { readWordPressSite } from '@studio/agent/node/site-database';
import { themesDir } from '@studio/agent/node/themes';
import { VIEWPORTS } from '@studio/agent/core/tools/screenshot-helpers';
import { forgetRenders, inspectPage } from '@studio/agent/node/page-inspection';
import type { OpenProblems } from '@studio/agent/node/open-problems';
import type { PendingWork } from '@studio/agent/core/pending-work';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { PageInspection } from '@studio/agent/node/page-inspection';

// The front page and the first published pages: a site's own pages, not a shop's catalogue.
const MAX_PAGES = 6;
// Page loads at once, so a render does not take the machine from the agent.
const CONCURRENCY = 4;

type Viewport = keyof typeof VIEWPORTS;
type Inspect = ( url: string, viewport: Viewport ) => Promise< PageInspection >;

interface PageResult {
	url: string;
	viewport: Viewport;
	problems: string[];
	bodyFontSize?: number;
	styleOverrides?: string[];
	headingCase?: string[];
}

// The text-transforms headings render with, by level, when the levels differ.
function headingCase( pages: PageResult[] ): string | undefined {
	const levels = new Map< string, Set< string > >();
	pages
		.flatMap( ( page ) => page.headingCase ?? [] )
		.sort()
		.forEach( ( entry ) => {
			const [ level, transform ] = entry.split( ' ' );
			levels.set( transform, ( levels.get( transform ) ?? new Set() ).add( level ) );
		} );
	return levels.size > 1
		? `Headings render with text-transform ${ [ ...levels ]
				.map( ( [ transform, at ] ) => `${ transform } on ${ [ ...at ].join( ', ' ) }` )
				.join( '; ' ) }.`
		: undefined;
}

// Each override of Global Styles the pages render, once, with where WordPress
// prints those styles: a fact of the theme, which may mean it.
function styleOverrides( pages: PageResult[] ): string | undefined {
	const lines = [ ...new Set( pages.flatMap( ( page ) => page.styleOverrides ?? [] ) ) ];
	return lines.length
		? [
				"Stylesheet rules override the site's Global Styles (theme.json and the Site Editor's styles) on the rendered pages. WordPress prints those styles as `:root :where(…)` rules, at the specificity of :root alone (WP_Theme_JSON::get_styles_for_block() in wp-includes/class-wp-theme-json.php), so a rule naming a class and the element wins:",
				...lines.slice( 0, 8 ).map( ( line ) => `- ${ line }` ),
		  ].join( '\n' )
		: undefined;
}

// The size body text renders at, at each viewport: the median of its pages'.
function bodyText( pages: PageResult[] ): string | undefined {
	const sizes = ( Object.keys( VIEWPORTS ) as Viewport[] ).flatMap( ( viewport ) => {
		const at = pages
			.filter( ( page ) => page.viewport === viewport && page.bodyFontSize )
			.map( ( page ) => page.bodyFontSize! )
			.sort( ( a, b ) => a - b );
		return at.length
			? [ `${ Math.round( at[ Math.floor( at.length / 2 ) ] * 10 ) / 10 }px on ${ viewport }` ]
			: [];
	} );
	return sizes.length ? `Body text renders at ${ sizes.join( ', ' ) }.` : undefined;
}

interface SiteState {
	// What the site renders from, as last read.
	fingerprint: string;
	// The problems of the site as first seen, by page and kind.
	firstSeen: Promise< Set< string > >;
	running?: Promise< void >;
	again: boolean;
	// The work the last change left running, as images being generated.
	writing?: PendingWork;
	verdict?: string;
	// What the site rendered from when it got the verdict.
	verdictFrom?: string;
}

// The y position is the only part of a contrast observation excluded from its grouping key.
const contrastObservation =
	/^( {2}.+?), at y (-?\d+), is (.+), a contrast ratio of ([\d.]+:1)(\..*)$/;

const pageAddress = ( url: string ) => {
	const { pathname, search } = new URL( url );
	return pathname + search;
};

// A problem by page, viewport and kind, without the measures that move as the page changes.
const problemKey = ( page: { url: string; viewport: Viewport }, problem: string ) =>
	`${ pageAddress( page.url ) } ${ page.viewport } ${ problem.replace( /\d+/g, '#' ) }`;

// The key of a site's render problems in OpenProblems.
const renderedPages = ( sitePath: string ) => `${ sitePath }#rendered pages`;

export class RenderCheck {
	private readonly sites = new Map< string, SiteState >();

	constructor(
		private readonly host: StudioAgentHost,
		private readonly open?: OpenProblems,
		private readonly inspect: Inspect = ( url, viewport ) =>
			inspectPage( url, VIEWPORTS[ viewport ] )
	) {}

	/**
	 * Before a call on a site: the first time, renders the site as it is, whose
	 * problems are the user's, and waits for it, so the call changes nothing it
	 * renders first. A site the session created had none.
	 */
	async seen( sitePath: string, { created = false }: { created?: boolean } = {} ): Promise< void > {
		const known = this.sites.get( sitePath );
		if ( known ) {
			await known.firstSeen;
			return;
		}
		const state: SiteState = {
			fingerprint: '',
			firstSeen: Promise.resolve( new Set() ),
			again: false,
		};
		state.firstSeen = ( async () => {
			state.fingerprint = await fingerprint( sitePath );
			const pages = created ? [] : await this.render( sitePath ).catch( () => undefined );
			return new Set(
				( pages ?? [] ).flatMap( ( page ) =>
					page.problems.map( ( problem ) => problemKey( page, problem ) )
				)
			);
		} )();
		this.sites.set( sitePath, state );
		await state.firstSeen;
	}

	/**
	 * After a call on a site: renders it again when what it renders from
	 * changed, once the work `writing` has running in the site, as images being
	 * generated, has written its files: a page rendered before then shows an
	 * image that is still coming as one that did not load, and the files
	 * finishing changes nothing that renders it again.
	 */
	async changed( sitePath: string, writing?: PendingWork ): Promise< void > {
		const state = this.sites.get( sitePath );
		if ( ! state ) {
			return this.seen( sitePath );
		}
		await state.firstSeen;
		const now = await fingerprint( sitePath );
		if ( now === state.fingerprint ) {
			return;
		}
		state.fingerprint = now;
		state.writing = writing;
		forgetRenders();
		// What the last render found is not known of the site now.
		this.open?.record( sitePath, renderedPages( sitePath ), undefined );
		if ( state.running ) {
			state.again = true;
			return;
		}
		const run = async () => {
			try {
				do {
					state.again = false;
					await this.check( sitePath, state ).catch( () => undefined );
				} while ( state.again );
			} finally {
				state.running = undefined;
			}
		};
		state.running = run();
	}

	/**
	 * The verdicts that have come since the last call, each once, while the
	 * site renders from what it did: a call that changed it since has a
	 * render of its own coming.
	 */
	async takeReports(): Promise< string > {
		const verdicts = await Promise.all(
			[ ...this.sites ].map( async ( [ sitePath, state ] ) => {
				const { verdict, verdictFrom } = state;
				state.verdict = undefined;
				return verdict && ( await fingerprint( sitePath ) ) === verdictFrom ? [ verdict ] : [];
			} )
		);
		return verdicts.flat().join( '\n' );
	}

	/** Waits for every render under way, as the turn ends. */
	async settle(): Promise< void > {
		await Promise.all( [ ...this.sites.values() ].map( ( state ) => state.running ) );
	}

	private async check( sitePath: string, state: SiteState ): Promise< void > {
		const renderedFrom = state.fingerprint;
		await state.writing?.settle();
		const pages = await this.render( sitePath, () => state.fingerprint !== renderedFrom );
		if ( ! pages || state.fingerprint !== renderedFrom ) {
			return;
		}
		const firstSeen = await state.firstSeen;
		const observations = pages.flatMap( ( page ) =>
			page.problems
				.filter( ( problem ) => ! firstSeen.has( problemKey( page, problem ) ) )
				.map( ( problem ) => ( { page, problem } ) )
		);
		// Groups keep first-appearance order: a contrast observation by all but its
		// y position, any other by its text, as a footer's on every page.
		type Observation = ( typeof observations )[ number ] & { match: RegExpExecArray | null };
		const groups = new Map< string, Observation[] >();
		observations.forEach( ( { page, problem } ) => {
			const match = contrastObservation.exec( problem );
			const key = JSON.stringify(
				match ? [ match[ 1 ], match[ 3 ], match[ 4 ], match[ 5 ] ] : [ problem ]
			);
			const group = groups.get( key ) ?? [];
			group.push( { page, problem, match } );
			groups.set( key, group );
		} );
		const found: string[] = [];
		for ( const group of groups.values() ) {
			const [ first ] = group;
			if ( group.length < 2 ) {
				found.push(
					`- ${ pageAddress( first.page.url ) } (${ first.page.viewport }): ${ first.problem }`
				);
				continue;
			}
			const locations = new Map< string, string[] >();
			for ( const item of group ) {
				const pathname = pageAddress( item.page.url );
				const at = locations.get( pathname ) ?? [];
				at.push(
					item.match ? `${ item.page.viewport } y${ item.match[ 2 ] }` : item.page.viewport
				);
				locations.set( pathname, at );
			}
			const match = first.match;
			found.push(
				`- ${
					match
						? `${ match[ 1 ].trimStart() }: ${ match[ 3 ] }, a contrast ratio of ${ match[ 4 ] }${
								match[ 5 ]
						  }`
						: first.problem.trimStart()
				}\n  Seen on:\n${ [ ...locations ]
					.map( ( [ pathname, at ] ) => `  ${ pathname } — ${ at.join( '; ' ) }` )
					.join( '\n' ) }`
			);
		}
		const paths = [ ...new Set( pages.map( ( page ) => pageAddress( page.url ) ) ) ];
		const rendered = `Studio rendered ${ paths.join(
			', '
		) } at desktop and mobile, as a visitor's browser loads them, after the last change`;
		const problem = found.length
			? [ `${ rendered }. What a visitor gets that the site did not have before:`, ...found ].join(
					'\n'
			  )
			: undefined;
		// Each finding is an item of the problem, by what groups it, not where it is seen.
		this.open?.record( sitePath, renderedPages( sitePath ), problem, false, [ ...groups.keys() ] );
		state.verdictFrom = renderedFrom;
		state.verdict = [
			problem ??
				`${ rendered }: each page loads, PHP prints no errors, every image and font loads, and nothing is wider than the screen${
					firstSeen.size ? ', past what the site had before' : ''
				}.`,
			bodyText( pages ),
			headingCase( pages ),
			styleOverrides( pages ),
		]
			.filter( Boolean )
			.join( '\n' );
	}

	// Each page at each viewport, while the site's server runs, taking no
	// page once `stale` says a later change has a render of its own coming.
	private async render(
		sitePath: string,
		stale = () => false
	): Promise< PageResult[] | undefined > {
		const site = await this.host.sites.findByFolder( sitePath );
		if ( ! site || ! ( await this.host.sites.isRunning( site ).catch( () => false ) ) ) {
			return undefined;
		}
		const urls = await pageUrls( sitePath, site.url );
		const jobs = urls.flatMap( ( url ) =>
			( Object.keys( VIEWPORTS ) as Viewport[] ).map( ( viewport ) => ( { url, viewport } ) )
		);
		const results: PageResult[] = [];
		let taken = 0;
		const next = async (): Promise< void > => {
			const at = taken++;
			const job = jobs[ at ];
			if ( ! job || stale() ) {
				return;
			}
			const inspection = await this.inspect( job.url, job.viewport ).catch(
				( error: unknown ) => ( {
					url: job.url,
					problems: [
						`The page did not load: ${ error instanceof Error ? error.message : error }.`,
					],
				} )
			);
			results[ at ] = { ...inspection, viewport: job.viewport };
			return next();
		};
		await Promise.all( Array.from( { length: CONCURRENCY }, next ) );
		return results;
	}
}

// The front page, then the published pages the front page is not.
async function pageUrls( sitePath: string, siteUrl: string ): Promise< string[] > {
	const home = `${ siteUrl.replace( /\/$/, '' ) }/`;
	const pages = await readWordPressSite( sitePath, ( site ) =>
		site
			.query< { id: number } >(
				`SELECT ID AS id FROM ${ site.prefix }posts WHERE post_type = 'page' AND post_status = 'publish' ORDER BY ID`
			)
			.map( ( { id } ) => id )
			.filter(
				( id ) =>
					! (
						site.option( 'show_on_front' ) === 'page' &&
						Number( site.option( 'page_on_front' ) ) === id
					)
			)
	).catch( () => [] as number[] );
	return [ home, ...pages.map( ( id ) => `${ home }?page_id=${ id }` ) ].slice( 0, MAX_PAGES );
}

// What a site renders from: its posts, the options that choose its theme,
// front page and plugins, and every file of its active themes.
async function fingerprint( sitePath: string ): Promise< string > {
	const options = await readWordPressSite( sitePath, ( site ) =>
		[ 'template', 'stylesheet', 'show_on_front', 'page_on_front', 'active_plugins' ].map(
			( name ) => JSON.stringify( site.option( name ) ?? null )
		)
	).catch( () => [] as string[] );
	const themes = [ ...new Set( options.slice( 0, 2 ).map( ( value ) => JSON.parse( value ) ) ) ]
		.filter( ( theme ): theme is string => typeof theme === 'string' && theme !== '' )
		.map( ( theme ) => themesDir( sitePath, theme ) );
	const files = ( await Promise.all( themes.map( fileVersions ) ) ).flat();
	return createHash( 'sha256' )
		.update(
			JSON.stringify( [ options, await readVersions( sitePath ).catch( () => ( {} ) ), files ] )
		)
		.digest( 'hex' );
}

async function fileVersions( dir: string ): Promise< string[] > {
	const entries = await readdir( dir, { recursive: true, withFileTypes: true } ).catch( () => [] );
	return Promise.all(
		entries
			.filter( ( entry ) => entry.isFile() )
			.map( async ( entry ) => {
				const file = path.join( entry.parentPath, entry.name );
				const { mtimeMs, size } = await stat( file ).catch( () => ( { mtimeMs: 0, size: 0 } ) );
				return `${ file } ${ mtimeMs } ${ size }`;
			} )
	).then( ( versions ) => versions.sort() );
}
