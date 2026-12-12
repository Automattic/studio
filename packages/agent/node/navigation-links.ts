/**
 * Navigation menu links to pages and posts visitors cannot open: drafts,
 * trashed ones, and ones that no longer exist. The Navigation block leaves a
 * link to one that is not published out of the menu
 * (render_block_core_navigation_link in wp-includes/blocks/navigation-link.php),
 * and a classic menu links visitors to a page they get a 404 for.
 */
import { readWordPressSite, type WordPressSite } from '@studio/agent/node/site-database';
import { readThemeTemplates } from '@studio/agent/node/site-templates';
import { problemSource } from '@studio/agent/node/problem-source';

const LINK = /<!--\s*wp:navigation-(?:link|submenu)\s+(\{[^]*?\})\s*\/?-->/g;

interface MenuLink {
	menu: string;
	label: string;
	id: number;
}

function blockLinks( menu: string, markup: string ): MenuLink[] {
	return [ ...markup.matchAll( LINK ) ].flatMap( ( match ) => {
		try {
			const attrs = JSON.parse( match[ 1 ] ) as { id?: unknown; kind?: unknown; label?: unknown };
			const id = Number( attrs.id );
			return attrs.kind === 'post-type' && id > 0
				? [ { menu, label: String( attrs.label ?? '' ), id } ]
				: [];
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

async function unpublishedMenuLinkProblems( sitePath: string ) {
	return readWordPressSite( sitePath, ( site ) => {
		const templates = readThemeTemplates( site );
		const links = [
			...site
				.query< { id: number; title: string; content: string } >(
					`SELECT ID AS id, post_title AS title, post_content AS content FROM ${ site.prefix }posts WHERE post_type = 'wp_navigation' AND post_status = 'publish' ORDER BY ID`
				)
				.flatMap( ( menu ) =>
					blockLinks( `the navigation menu "${ menu.title }" (post ${ menu.id })`, menu.content )
				),
			...( templates.blockTheme
				? templates.headerAndFooter().flatMap( ( part ) => blockLinks( part.source, part.content ) )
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
				} to ${ what }, which ${ describeStatus(
					target?.status
				) }, so visitors cannot open it: the Navigation block leaves the link out of the menu, and a classic menu leads to a 404. Publish the ${
					target?.type ?? 'page'
				}, or link the menu to a published one.`,
			];
		} );
	} );
}

export const navigationLinks = problemSource( 'navigation links', unpublishedMenuLinkProblems );
