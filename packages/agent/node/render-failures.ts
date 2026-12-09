/**
 * The pages, templates and template parts a session changed that fail to
 * render: the running site answers their page with a server error, or with
 * a PHP fatal error, or WordPress's critical error screen, in the page.
 */
import { readWordPressSite } from '@studio/agent/node/site-database';
import { sitePageUrl } from '@studio/agent/node/page-urls';
import type { CheckedSite } from '@studio/agent/node/turn-end-checks';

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

export async function renderFailureProblems( { path: sitePath, url, changed }: CheckedSite ) {
	if ( ! url ) {
		return [];
	}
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
