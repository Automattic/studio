/**
 * Navigation menu links to pages and posts visitors cannot open: drafts,
 * trashed ones, and ones that no longer exist. The Navigation block leaves a
 * link to one that is not published out of the menu
 * (render_block_core_navigation_link in wp-includes/blocks/navigation-link.php)
 * when the link names it by ID. A link that is only an address, and a classic
 * menu, lead visitors to a 404.
 */
import { readWordPressSite, type WordPressSite } from '@studio/agent/node/site-database';
import { readThemeTemplates } from '@studio/agent/node/site-templates';
import { problemSource } from '@studio/agent/node/problem-source';

const LINK = /<!--\s*wp:navigation-(?:link|submenu)\s+(\{[^]*?\})\s*\/?-->/g;

interface MenuLink {
	menu: string;
	label: string;
	id: number;
	// Whether the link is only an address, which the Navigation block shows whatever it leads to.
	addressOnly?: boolean;
}

interface Post {
	id: number;
	slug: string;
	title: string;
	status: string;
}

const slugOf = ( title: string ) =>
	title
		.normalize( 'NFD' )
		.replace( /\p{M}/gu, '' )
		.toLowerCase()
		.replace( /[^\p{L}\p{N}]+/gu, '-' )
		.replace( /^-|-$/g, '' );

// The unpublished page or post an address on the site is meant for. WordPress gives a draft no slug
// until it is published, so a draft goes by the one its title will get.
function unpublishedPostAt( site: WordPressSite, url: string ): number | undefined {
	const home = site.option( 'home' ) ?? 'http://localhost';
	const address = URL.canParse( url, home ) ? new URL( url, home ) : undefined;
	if ( ! address || address.host !== new URL( home ).host ) {
		return undefined;
	}
	const posts = site.query< Post >(
		`SELECT ID AS id, post_name AS slug, post_title AS title, post_status AS status FROM ${ site.prefix }posts WHERE post_type IN ( 'page', 'post' ) AND post_status IN ( 'publish', 'draft', 'pending', 'private', 'future', 'trash' )`
	);
	const id = Number( address.searchParams.get( 'page_id' ) ?? address.searchParams.get( 'p' ) );
	const slug = address.pathname.split( '/' ).filter( Boolean ).pop();
	const matches = posts.filter( ( post ) =>
		id
			? post.id === id
			: slug && ( post.slug.replace( /__trashed$/, '' ) || slugOf( post.title ) ) === slug
	);
	return matches.some( ( post ) => post.status === 'publish' ) ? undefined : matches[ 0 ]?.id;
}

function blockLinks( site: WordPressSite, menu: string, markup: string ): MenuLink[] {
	return [ ...markup.matchAll( LINK ) ].flatMap( ( match ) => {
		try {
			const attrs = JSON.parse( match[ 1 ] ) as {
				id?: unknown;
				kind?: unknown;
				label?: unknown;
				url?: unknown;
			};
			const label = String( attrs.label ?? '' );
			const id = Number( attrs.id );
			if ( attrs.kind === 'post-type' && id > 0 ) {
				return [ { menu, label, id } ];
			}
			const target =
				typeof attrs.url === 'string' ? unpublishedPostAt( site, attrs.url ) : undefined;
			return target ? [ { menu, label, id: target, addressOnly: true } ] : [];
		} catch {
			return [];
		}
	} );
}

function classicLinks( site: WordPressSite ): MenuLink[] {
	return site
		.query< { item: number; title: string; target: string } >(
			`SELECT p.ID AS item, p.post_title AS title, target.meta_value AS target FROM ${ site.prefix }posts p
			JOIN ${ site.prefix }postmeta type ON type.post_id = p.ID AND type.meta_key = '_menu_item_type' AND type.meta_value = 'post_type'
			JOIN ${ site.prefix }postmeta target ON target.post_id = p.ID AND target.meta_key = '_menu_item_object_id'
			WHERE p.post_type = 'nav_menu_item' AND p.post_status = 'publish'`
		)
		.map( ( row ) => ( {
			menu: `the classic menu item ${ row.item }`,
			label: row.title,
			id: Number( row.target ),
		} ) );
}

function describeStatus( status: string | undefined ): string {
	if ( ! status ) {
		return 'does not exist';
	}
	if ( status === 'trash' ) {
		return 'is in the trash';
	}
	return status === 'draft' ? 'is a draft' : `is ${ status }, not published`;
}

// A page can be unpublished because the user wants it so, which the menu then has to fit.
function whatToDo( link: MenuLink, target?: { type: string; status: string } ): string {
	if ( ! target || target.status === 'trash' ) {
		return 'Take the link out of the menu, or link it to a published page.';
	}
	const { type } = target;
	return link.addressOnly
		? `If the user wants the ${ type } unpublished, give the menu item "id":${ link.id },"type":"${ type }","kind":"post-type": WordPress then keeps it out of the menu until the ${ type } is published. Tell the user so. Otherwise publish the ${ type }.`
		: `If the user wants the ${ type } unpublished, change nothing and tell them visitors get the link once it is published. Otherwise publish the ${ type }.`;
}

async function unpublishedMenuLinkProblems( sitePath: string ) {
	return readWordPressSite( sitePath, ( site ) => {
		const templates = readThemeTemplates( site );
		const links = [
			...site
				.query< { id: number; title: string; content: string } >(
					`SELECT ID AS id, post_title AS title, post_content AS content FROM ${ site.prefix }posts WHERE post_type = 'wp_navigation' AND post_status = 'publish' ORDER BY ID`
				)
				.flatMap( ( menu ) =>
					blockLinks(
						site,
						`the navigation menu "${ menu.title }" (post ${ menu.id })`,
						menu.content
					)
				),
			...( templates.blockTheme
				? templates
						.headerAndFooter()
						.flatMap( ( part ) => blockLinks( site, part.source, part.content ) )
				: [] ),
			...classicLinks( site ),
		];
		return links.flatMap( ( link ) => {
			const [ target ] = site.query< { type: string; status: string; title: string } >(
				`SELECT post_type AS type, post_status AS status, post_title AS title FROM ${ site.prefix }posts WHERE ID = ?`,
				link.id
			);
			if ( target?.status === 'publish' ) {
				return [];
			}
			const what = target
				? `${ target.type } ${ link.id } "${ target.title }"`
				: `post ${ link.id }`;
			return [
				`${ link.menu } links${
					link.label ? ` "${ link.label }"` : ''
				} to ${ what }, which ${ describeStatus( target?.status ) }, so visitors cannot open it: ${
					link.addressOnly
						? 'the menu shows the link, and it leads to a 404'
						: 'the Navigation block leaves the link out of the menu, and a classic menu leads to a 404'
				}. ${ whatToDo( link, target ) }`,
			];
		} );
	} );
}

export const navigationLinks = problemSource( 'navigation links', unpublishedMenuLinkProblems );
