/**
 * Studio renders the pages of a site a call changed, as a visitor's browser
 * loads them at desktop and mobile, and states on the agent's next call what
 * is broken on them, or that nothing is. An agent that would otherwise
 * screenshot each page at each viewport to learn whether it works hears it
 * without asking.
 *
 * A call that changes what a site renders (its theme's files, its posts, the
 * options that choose them) starts a render of the site's front page and
 * published pages in the background; a render a later change makes stale is
 * dropped, and the site is rendered again. What the site had as Studio first
 * saw it is the user's site as it was, and is not raised.
 *
 * Rendering takes a browser and a share of the machine's CPU and memory, so it
 * is off unless STUDIO_AGENT_RENDER_CHECK=1 is set in the environment of the
 * process that runs the agent.
 */
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { readdir, stat } from 'fs/promises';
import path from 'path';
import { inspectPage, type PageInspection } from '@studio/agent/node/page-inspection';
import { VIEWPORTS } from '@studio/agent/node/tools/screenshot-helpers';
import type { StudioAgentHost } from '@studio/agent/node/host';

// The front page and the first published pages: a site's own pages, not a shop's catalogue.
const MAX_PAGES = 6;
// Page loads at once, so a render does not take the machine from the agent.
const CONCURRENCY = 4;

type Viewport = keyof typeof VIEWPORTS;
type Inspect = ( url: string, viewport: Viewport ) => Promise< PageInspection >;

/** Whether background renders are on, as the environment sets them. */
function renderChecksEnabled( env: NodeJS.ProcessEnv = process.env ): boolean {
	return env.STUDIO_AGENT_RENDER_CHECK === '1';
}

interface PageResult extends PageInspection {
	viewport: Viewport;
}

interface Fingerprint {
	digest: string;
	// Each published page's own version, by ID, to render the changed ones first.
	pages: Map< number, string >;
}

interface SiteState {
	// What the site renders from, as last read.
	fingerprint: Fingerprint;
	// The problems of the site as first seen, by page and kind.
	firstSeen: Promise< Set< string > >;
	// The pages the last change touched, rendered before the others.
	changedPages: number[];
	running?: Promise< void >;
	again: boolean;
	beforeRender?: () => Promise< void >;
	verdict?: { text: string; broken: boolean; from: string };
}

const pageAddress = ( url: string ) => {
	const { pathname, search } = new URL( url );
	return pathname + search;
};

// A problem by page, viewport and kind, without the measures that move as the page changes.
const problemKey = ( page: { url: string; viewport: Viewport }, problem: string ) =>
	`${ pageAddress( page.url ) } ${ page.viewport } ${ problem.replace( /\d+/g, '#' ) }`;

export class RenderCheck {
	private readonly sites = new Map< string, SiteState >();

	constructor(
		private readonly host: StudioAgentHost,
		private readonly inspect: Inspect = ( url, viewport ) =>
			inspectPage( url, VIEWPORTS[ viewport ] )
	) {}

	/**
	 * Before a call that can change a site: the first time, renders the site as
	 * it is, whose problems are the user's, and waits for it, so the call
	 * changes nothing it renders first. A site the session created has none.
	 */
	async seen( sitePath: string, { created = false }: { created?: boolean } = {} ): Promise< void > {
		const known = this.sites.get( sitePath );
		if ( known ) {
			await known.firstSeen;
			return;
		}
		const state: SiteState = {
			fingerprint: { digest: '', pages: new Map() },
			firstSeen: Promise.resolve( new Set() ),
			changedPages: [],
			again: false,
		};
		state.firstSeen = ( async () => {
			state.fingerprint = await fingerprint( sitePath );
			const pages = created ? [] : await this.render( sitePath, state ).catch( () => undefined );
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
	 * After a call that can change a site: renders it again in the background
	 * when what it renders from changed. `beforeRender` waits for the work the
	 * call left running, as images being generated, so a page is not rendered
	 * with an image that is still coming.
	 */
	async changed( sitePath: string, beforeRender?: () => Promise< void > ): Promise< void > {
		const state = this.sites.get( sitePath );
		if ( ! state ) {
			return this.seen( sitePath );
		}
		await state.firstSeen;
		const now = await fingerprint( sitePath );
		if ( now.digest === state.fingerprint.digest ) {
			return;
		}
		state.changedPages = [ ...now.pages ]
			.filter( ( [ id, version ] ) => state.fingerprint.pages.get( id ) !== version )
			.map( ( [ id ] ) => id );
		state.fingerprint = now;
		state.beforeRender = beforeRender;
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
	 * site renders from what it did: a call that changed it since has a render
	 * of its own coming.
	 */
	async takeReports(): Promise< string > {
		const verdicts = await Promise.all(
			[ ...this.sites ].map( async ( [ sitePath, state ] ) => {
				const { verdict } = state;
				state.verdict = undefined;
				return verdict && ( await fingerprint( sitePath ) ).digest === verdict.from
					? [ verdict.text ]
					: [];
			} )
		);
		return verdicts.flat().join( '\n' );
	}

	/** Whether a render is under way, or one found problems the agent has not heard. */
	mayReport(): boolean {
		return [ ...this.sites.values() ].some( ( state ) => state.running || state.verdict?.broken );
	}

	/**
	 * Waits for every render under way, as the turn ends, and takes what they
	 * found broken. A verdict that nothing is broken ends nothing, so it is dropped.
	 */
	async settleProblems(): Promise< string | undefined > {
		await Promise.all( [ ...this.sites.values() ].map( ( state ) => state.running ) );
		const broken = [ ...this.sites.values() ].some( ( state ) => state.verdict?.broken );
		const reports = await this.takeReports();
		return broken ? reports : undefined;
	}

	private async check( sitePath: string, state: SiteState ): Promise< void > {
		const renderedFrom = state.fingerprint.digest;
		await state.beforeRender?.().catch( () => undefined );
		const pages = await this.render(
			sitePath,
			state,
			() => state.fingerprint.digest !== renderedFrom
		);
		if ( ! pages || state.fingerprint.digest !== renderedFrom ) {
			return;
		}
		const firstSeen = await state.firstSeen;
		// A problem the same on several pages and viewports, as a footer's, is listed once.
		const groups = new Map< string, PageResult[] >();
		for ( const page of pages ) {
			for ( const problem of page.problems ) {
				if ( ! firstSeen.has( problemKey( page, problem ) ) ) {
					groups.set( problem, [ ...( groups.get( problem ) ?? [] ), page ] );
				}
			}
		}
		const found = [ ...groups ].map( ( [ problem, on ] ) => {
			if ( on.length < 2 ) {
				return `- ${ pageAddress( on[ 0 ].url ) } (${ on[ 0 ].viewport }): ${ problem }`;
			}
			const where = new Map< string, Viewport[] >();
			for ( const page of on ) {
				const address = pageAddress( page.url );
				where.set( address, [ ...( where.get( address ) ?? [] ), page.viewport ] );
			}
			return `- ${ problem }\n  Seen on: ${ [ ...where ]
				.map( ( [ address, viewports ] ) => `${ address } (${ viewports.join( ', ' ) })` )
				.join( '; ' ) }`;
		} );
		const addresses = [ ...new Set( pages.map( ( page ) => pageAddress( page.url ) ) ) ];
		const rendered = `Studio rendered ${ addresses.join(
			', '
		) } at desktop and mobile, as a visitor's browser loads them, after the last change`;
		state.verdict = {
			from: renderedFrom,
			broken: found.length > 0,
			text: found.length
				? [
						`${ rendered }. What a visitor gets that the site did not have before:`,
						...found,
				  ].join( '\n' )
				: `${ rendered }: each page loads, PHP prints no errors, every image loads, nothing is wider than the screen or cut off at its edge, and all text is readable${
						firstSeen.size ? ', past what the site had before' : ''
				  }.`,
		};
	}

	// Each page at each viewport, while the site's server runs, taking no page
	// once `stale` says a later change has a render of its own coming.
	private async render(
		sitePath: string,
		state: SiteState,
		stale = () => false
	): Promise< PageResult[] | undefined > {
		const site = await this.host.sites.findByFolder( sitePath );
		if ( ! site || ! ( await this.host.sites.isRunning( site ).catch( () => false ) ) ) {
			return undefined;
		}
		const urls = pageUrls( site.url, state );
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
		// In the order of the pages, as jobs a stale render skipped leave holes.
		return results.filter( Boolean );
	}
}

// The front page, then the published pages the front page is not, those the
// last change touched first.
function pageUrls( siteUrl: string, state: SiteState ): string[] {
	const home = `${ siteUrl.replace( /\/$/, '' ) }/`;
	const ids = [ ...state.fingerprint.pages.keys() ];
	const changed = state.changedPages.filter( ( id ) => ids.includes( id ) );
	const ordered = [ ...changed, ...ids.filter( ( id ) => ! changed.includes( id ) ) ];
	return [ home, ...ordered.map( ( id ) => `${ home }?page_id=${ id }` ) ].slice( 0, MAX_PAGES );
}

interface PostRow {
	id: number;
	type: string;
	status: string;
	modified: string;
	content: string;
}

// What a site renders from, read from its SQLite database without starting it:
// its posts, the options that choose its theme, front page and plugins, and
// every file of its active theme and its parent.
async function fingerprint( sitePath: string ): Promise< Fingerprint > {
	const hash = createHash( 'sha256' );
	const pages = new Map< number, string >();
	const themes = new Set< string >();
	const dbPath = path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
	if ( existsSync( dbPath ) ) {
		try {
			const config = readFileSync( path.join( sitePath, 'wp-config.php' ), 'utf8' );
			const prefix = /\$table_prefix\s*=\s*['"](\w+)['"]/.exec( config )?.[ 1 ] ?? 'wp_';
			const { DatabaseSync } = await import( 'node:sqlite' );
			// Waits for a running site's write to finish rather than failing.
			const db = new DatabaseSync( dbPath, { readOnly: true, timeout: 5000 } );
			try {
				const options = db
					.prepare(
						`SELECT option_name AS name, option_value AS value FROM ${ prefix }options WHERE option_name IN ('template', 'stylesheet', 'show_on_front', 'page_on_front', 'active_plugins') ORDER BY option_name`
					)
					.all() as Array< { name: string; value: string } >;
				hash.update( JSON.stringify( options ) );
				options
					.filter( ( { name, value } ) => [ 'template', 'stylesheet' ].includes( name ) && value )
					.forEach( ( { value } ) => themes.add( value ) );
				const frontPage =
					options.find( ( { name } ) => name === 'show_on_front' )?.value === 'page'
						? Number( options.find( ( { name } ) => name === 'page_on_front' )?.value )
						: 0;
				const posts = db
					.prepare(
						`SELECT ID AS id, post_type AS type, post_status AS status, post_modified_gmt AS modified, post_content AS content FROM ${ prefix }posts WHERE post_type NOT IN ('revision', 'customize_changeset') AND post_status <> 'auto-draft' ORDER BY ID`
					)
					.all() as unknown as PostRow[];
				for ( const post of posts ) {
					const version = createHash( 'sha256' )
						.update( `${ post.status } ${ post.modified } ${ post.content ?? '' }` )
						.digest( 'hex' );
					hash.update( `${ post.id } ${ post.type } ${ version }\n` );
					if ( post.type === 'page' && post.status === 'publish' && post.id !== frontPage ) {
						pages.set( Number( post.id ), version );
					}
				}
			} finally {
				db.close();
			}
		} catch {
			// A site whose database cannot be read is fingerprinted by its theme files alone.
		}
	}
	for ( const theme of [ ...themes ].sort() ) {
		hash.update(
			( await fileVersions( path.join( sitePath, 'wp-content', 'themes', theme ) ) ).join( '\n' )
		);
	}
	return { digest: hash.digest( 'hex' ), pages };
}

async function fileVersions( dir: string ): Promise< string[] > {
	const entries = await readdir( dir, { recursive: true, withFileTypes: true } ).catch( () => [] );
	const versions = await Promise.all(
		entries
			.filter( ( entry ) => entry.isFile() )
			.map( async ( entry ) => {
				const file = path.join( entry.parentPath, entry.name );
				const { mtimeMs, size } = await stat( file ).catch( () => ( { mtimeMs: 0, size: 0 } ) );
				return `${ file } ${ mtimeMs } ${ size }`;
			} )
	);
	return versions.sort();
}

// Kept per chat session, so a site's first-seen problems hold across its turns.
const renderChecks = new WeakMap< object, RenderCheck >();

/** The session's render check, or none while background renders are off. */
export function getRenderCheck( session: object, host: StudioAgentHost ): RenderCheck | undefined {
	if ( ! renderChecksEnabled() ) {
		return undefined;
	}
	let check = renderChecks.get( session );
	if ( ! check ) {
		check = new RenderCheck( host );
		renderChecks.set( session, check );
	}
	return check;
}
