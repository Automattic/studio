/**
 * Studio's checks of the sites a turn changed, run as the agent ends its turn.
 * What they find is raised to the agent in one message, so it fixes it or asks
 * the user; each problem is raised once. A site's problems are compared with
 * the site as Studio first saw it in the session, so what the user's site
 * already had is not raised as the turn's.
 *
 * Each check is a function of the module that knows that part of WordPress.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { frontPageContentProblems } from '@studio/agent/node/front-page-template';
import { unpublishedMenuLinkProblems } from '@studio/agent/node/navigation-links';
import { renderFailureProblems } from '@studio/agent/node/render-failures';
import { homeOnlyAnchorProblems } from '@studio/agent/node/section-links';
import { readWordPressSite } from '@studio/agent/node/site-database';
import { activeThemes, themeDirectory } from '@studio/agent/node/site-templates';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';
import type { SessionManager } from '@earendil-works/pi-coding-agent';

/** What a session's calls changed on a site since Studio first saw it. */
interface ChangedContent {
	pages: Array< { id: number; title: string } >;
	// The slugs of the templates and template parts changed, in the Site Editor or in a theme's files.
	templates: string[];
	parts: string[];
}

/** A site as a check sees it. */
export interface CheckedSite {
	path: string;
	// The site's address while it is running.
	url?: string;
	changed: ChangedContent;
}

/** A check of a site: what is wrong with it, one problem per item. */
type SiteCheck = ( site: CheckedSite ) => Promise< string[] >;

const SITE_CHECKS: SiteCheck[] = [
	frontPageContentProblems,
	homeOnlyAnchorProblems,
	unpublishedMenuLinkProblems,
	renderFailureProblems,
];

const NOTHING_CHANGED: ChangedContent = { pages: [], templates: [], parts: [] };

interface ContentItem {
	kind: 'page' | 'template' | 'part';
	key: string;
	id?: number;
	title?: string;
	slug: string;
	fingerprint: string;
}

const hash = ( text: string ) => createHash( 'sha1' ).update( text ).digest( 'hex' );

// The pages, templates and template parts of a site, each with a fingerprint of what it holds.
async function readContent( sitePath: string ): Promise< Map< string, ContentItem > > {
	const items = new Map< string, ContentItem >();
	await readWordPressSite( sitePath, ( site ) => {
		const rows = site.query< {
			id: number;
			type: string;
			status: string;
			slug: string;
			title: string;
			content: string;
		} >(
			`SELECT ID AS id, post_type AS type, post_status AS status, post_name AS slug, post_title AS title, post_content AS content
			FROM ${ site.prefix }posts WHERE post_type IN ('page', 'wp_template', 'wp_template_part')`
		);
		for ( const row of rows ) {
			const kind = row.type === 'page' ? 'page' : row.type === 'wp_template' ? 'template' : 'part';
			items.set( `post:${ row.id }`, {
				kind,
				key: `post:${ row.id }`,
				id: row.id,
				title: row.title,
				slug: row.slug,
				fingerprint: hash( `${ row.status }\n${ row.slug }\n${ row.title }\n${ row.content }` ),
			} );
		}
		for ( const theme of activeThemes( site ) ) {
			for ( const [ folder, kind ] of [
				[ 'templates', 'template' ],
				[ 'parts', 'part' ],
			] as const ) {
				const dir = path.join( themeDirectory( site, theme ), folder );
				for ( const name of existsSync( dir ) ? readdirSync( dir ) : [] ) {
					if ( ! name.endsWith( '.html' ) ) {
						continue;
					}
					const key = `file:${ theme }/${ folder }/${ name }`;
					let content = '';
					try {
						content = readFileSync( path.join( dir, name ), 'utf8' );
					} catch {
						continue;
					}
					items.set( key, {
						kind,
						key,
						slug: name.slice( 0, -'.html'.length ),
						fingerprint: hash( content ),
					} );
				}
			}
		}
	} );
	return items;
}

function changedSince(
	before: Map< string, ContentItem >,
	now: Map< string, ContentItem >
): ChangedContent {
	const changed: ChangedContent = { pages: [], templates: [], parts: [] };
	for ( const item of now.values() ) {
		if ( before.get( item.key )?.fingerprint === item.fingerprint ) {
			continue;
		}
		if ( item.kind === 'page' && item.id ) {
			changed.pages.push( { id: item.id, title: item.title ?? '' } );
		} else {
			const slugs = item.kind === 'template' ? changed.templates : changed.parts;
			if ( ! slugs.includes( item.slug ) ) {
				slugs.push( item.slug );
			}
		}
	}
	return changed;
}

interface Baseline {
	content: Map< string, ContentItem >;
	problems: Set< string >;
}

export class TurnEndChecks {
	private readonly baselines = new Map< string, Promise< Baseline > >();
	private readonly raised = new Set< string >();

	constructor( private readonly host: StudioAgentHost ) {}

	/** Notes a site as it is before a call that can change it, the first time in the session. */
	async see( sitePath: string ): Promise< void > {
		if ( ! this.baselines.has( sitePath ) ) {
			this.baselines.set(
				sitePath,
				( async () => {
					const content = await readContent( sitePath ).catch( () => new Map() );
					const problems = await this.run( { path: sitePath, changed: NOTHING_CHANGED } );
					return { content, problems: new Set( problems ) };
				} )()
			);
		}
		await this.baselines.get( sitePath );
	}

	/** The problems on the sites seen that they did not have at first, and that were not raised before. */
	async raise(): Promise< string[] > {
		const found = await Promise.all(
			[ ...this.baselines ].map( async ( [ sitePath, baseline ] ) => {
				const { content, problems: before } = await baseline;
				const now = await readContent( sitePath ).catch( () => content );
				const problems = await this.run( {
					path: sitePath,
					url: await this.runningUrl( sitePath ),
					changed: changedSince( content, now ),
				} );
				return problems.filter( ( problem ) => ! before.has( problem ) );
			} )
		);
		const problems = [ ...new Set( found.flat() ) ].filter(
			( problem ) => ! this.raised.has( problem )
		);
		problems.forEach( ( problem ) => this.raised.add( problem ) );
		return problems;
	}

	private async run( site: CheckedSite ): Promise< string[] > {
		const problems = await Promise.all(
			SITE_CHECKS.map( ( check ) => check( site ).catch( () => [] as string[] ) )
		);
		return problems.flat();
	}

	private async runningUrl( sitePath: string ): Promise< string | undefined > {
		try {
			const site = await this.host.sites.findByFolder( sitePath );
			return site && ( await this.host.sites.isRunning( site ) ) ? site.url : undefined;
		} catch {
			return undefined;
		}
	}
}

/**
 * The local sites a tool call can change: the conversation's site, and the
 * site a call names by `nameOrPath` or by a file `path` in it.
 */
export async function sitesOfCall(
	host: StudioAgentHost,
	params: unknown,
	activeSitePath: string | undefined,
	resolvePath: ( file: string ) => string
): Promise< string[] > {
	const sites = activeSitePath ? [ activeSitePath ] : [];
	const { nameOrPath, path: file } = ( params ?? {} ) as Record< string, unknown >;
	if ( typeof nameOrPath === 'string' ) {
		const site = await host.sites.resolve( nameOrPath ).catch( () => undefined );
		if ( site ) {
			sites.push( site.path );
		}
	}
	if ( typeof file === 'string' ) {
		const absolute = resolvePath( file );
		const all = await host.sites.all().catch( () => [] as HostSite[] );
		const site = all.find(
			( candidate ) =>
				absolute === candidate.path || absolute.startsWith( candidate.path + path.sep )
		);
		if ( site ) {
			sites.push( site.path );
		}
	}
	return [ ...new Set( sites ) ];
}

/**
 * The message that continues a turn with what the checks found. It reaches the
 * model in the user's role, so it says it is Studio's; the user does not see it.
 */
export function describeTurnEndProblems( problems: string[] ): string {
	return [
		"Studio checked the sites this turn changed. Each item is how WordPress treats the site as it is now. The turn is done when each is resolved, or, for one that needs the user's choice, when the user is asked:",
		...problems.map( ( problem ) => `- ${ problem }` ),
	].join( '\n' );
}

// Kept per chat session, so a site's state when Studio first saw it holds across turns.
const checksBySession = new WeakMap< SessionManager, TurnEndChecks >();

export function getTurnEndChecks( session: SessionManager, host: StudioAgentHost ): TurnEndChecks {
	let checks = checksBySession.get( session );
	if ( ! checks ) {
		checks = new TurnEndChecks( host );
		checksBySession.set( session, checks );
	}
	return checks;
}
