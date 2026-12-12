/**
 * The pages, templates and template parts a session changed that fail to
 * render: the running site answers their page with a server error, or with
 * a PHP fatal error, or WordPress's critical error screen, in the page.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readWordPressSite } from '@studio/agent/node/site-database';
import { sitePageUrl } from '@studio/agent/node/page-urls';
import { activeThemes, themeDirectory } from './site-templates';
import type { SiteChangeSource, Versions } from './site-changes';

/** What a session's calls changed on a site since Studio first saw it. */
interface ChangedContent {
	pages: Array< { id: number; title: string } >;
	// The slugs of the templates and template parts changed, in the Site Editor or in a theme's files.
	templates: string[];
	parts: string[];
}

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
async function readContent( sitePath: string ): Promise< Versions > {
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
	return Object.fromEntries(
		[ ...items ].map( ( [ key, item ] ) => [ key, JSON.stringify( item ) ] )
	);
}

function changedSince( before: Versions, now: Versions ): ChangedContent {
	const changed: ChangedContent = { pages: [], templates: [], parts: [] };
	for ( const [ key, version ] of Object.entries( now ) ) {
		if ( before[ key ] === version ) {
			continue;
		}
		const item = JSON.parse( version ) as ContentItem;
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

const FATAL =
	/(?:PHP )?(?:Fatal|Parse) error(?:<\/b>)?:\s*([^\n<]*)|There has been a critical error on this website/i;
const FETCH_TIMEOUT_MS = 15_000;

/** The page of a site a template renders at, as a path, for a template slug. */
function templatePath(
	slug: string,
	first: ( type: string ) => number | undefined
): string | undefined {
	if ( [ 'front-page', 'home', 'index' ].includes( slug ) ) {
		return '/';
	}
	const page = /^page-(.+)$/.exec( slug )?.[ 1 ];
	if ( page ) {
		return /^\d+$/.test( page ) ? `/?page_id=${ page }` : `/?pagename=${ page }`;
	}
	if ( slug === 'page' || slug === 'singular' ) {
		const id = first( 'page' );
		return id ? `/?page_id=${ id }` : undefined;
	}
	if ( slug === 'single' ) {
		const id = first( 'post' );
		return id ? `/?p=${ id }` : undefined;
	}
	if ( slug === '404' ) {
		return '/?p=2147483647';
	}
	return '/';
}

async function render( url: string ): Promise< { status: number; fatal?: string } | undefined > {
	try {
		const response = await fetch( url, { signal: AbortSignal.timeout( FETCH_TIMEOUT_MS ) } );
		const body = await response.text();
		const fatal = FATAL.exec( body );
		return {
			status: response.status,
			fatal: fatal ? ( fatal[ 1 ]?.trim() || fatal[ 0 ] ).slice( 0, 300 ) : undefined,
		};
	} catch {
		// A site that does not answer is not a page that fails to render.
		return undefined;
	}
}

async function renderFailureProblems( sitePath: string, url: string, changed: ChangedContent ) {
	const byPath = new Map< string, string[] >();
	const add = ( pagePath: string | undefined, what: string ) => {
		if ( pagePath ) {
			byPath.set( pagePath, [ ...( byPath.get( pagePath ) ?? [] ), what ] );
		}
	};
	await readWordPressSite( sitePath, ( site ) => {
		const first = ( type: string ) =>
			site.query< { id: number } >(
				`SELECT ID AS id FROM ${ site.prefix }posts WHERE post_type = ? AND post_status = 'publish' ORDER BY ID LIMIT 1`,
				type
			)[ 0 ]?.id;
		const published = ( id: number ) =>
			site.query< { status: string } >(
				`SELECT post_status AS status FROM ${ site.prefix }posts WHERE ID = ?`,
				id
			)[ 0 ]?.status === 'publish';
		for ( const page of changed.pages ) {
			if ( published( page.id ) ) {
				add( `/?page_id=${ page.id }`, `page ${ page.id } "${ page.title }"` );
			}
		}
		for ( const slug of changed.templates ) {
			add( templatePath( slug, first ), `the ${ slug } template` );
		}
		for ( const slug of changed.parts ) {
			add( '/', `the ${ slug } template part` );
		}
	} );
	const problems = await Promise.all(
		[ ...byPath ].map( async ( [ pagePath, what ] ) => {
			const pageUrl = sitePageUrl( url, pagePath );
			const result = await render( pageUrl );
			if ( ! result || ( result.status < 500 && ! result.fatal ) ) {
				return undefined;
			}
			const answer = result.fatal
				? `the page shows a PHP fatal error (HTTP ${ result.status }): ${ result.fatal }`
				: `the site answers HTTP ${ result.status }`;
			return `${ what.join( ', ' ) } ${
				what.length === 1 ? 'fails' : 'fail'
			} to render: at ${ pageUrl } ${ answer }. Find the cause and fix it.`;
		} )
	);
	return problems.filter( ( problem ): problem is string => !! problem );
}

export const renderFailures: SiteChangeSource = {
	name: 'render failures',
	checkAtTurnEnd: true,
	read: readContent,
	async check( site, before, after, host ) {
		const changed = changedSince( before, after );
		if ( ! ( changed.pages.length || changed.templates.length || changed.parts.length ) ) {
			return { reports: [] };
		}
		const current = await host.sites.findByFolder( site.path );
		if ( ! current?.url || ! ( await host.sites.isRunning( current ) ) ) {
			return { reports: [] };
		}
		const problems = await renderFailureProblems( site.path, current.url, changed );
		return {
			reports: problems.map( ( problem ) => ( { key: problem, problem, atTurnEnd: true } ) ),
		};
	},
};
