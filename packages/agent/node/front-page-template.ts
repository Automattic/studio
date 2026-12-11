/**
 * The template WordPress renders the front page with, and whether it renders
 * a static front page's content: a front-page template comes first, whatever
 * Settings → Reading picks (get_front_page_template in wp-includes/template.php),
 * then the page template hierarchy for a page, or home.html for the latest
 * posts, and only a core/post-content block shows the page.
 */
import { readWordPressSite, type WordPressSite } from '@studio/agent/node/site-database';
import {
	readThemeTemplates,
	type ThemeFile,
	type ThemeTemplates,
} from '@studio/agent/node/site-templates';
import { problemSource } from '@studio/agent/node/problem-source';

const REQUIREMENT = 'https://make.wordpress.org/themes/handbook/review/required/';
const POST_CONTENT = /<!--\s*wp:post-content\b/;

interface FrontPage {
	// The template WordPress renders there.
	template: ThemeFile;
	// The page Settings → Reading shows there, when it shows a page.
	page?: { id: number; title: string; content: string };
}

/** What WordPress renders at the front page of a block theme, if Studio can tell. */
export function readFrontPage(
	site: WordPressSite,
	templates: ThemeTemplates
): FrontPage | undefined {
	if ( ! templates.blockTheme ) {
		return undefined;
	}
	const pick = ( slugs: string[] ) =>
		slugs.map( ( slug ) => templates.template( slug ) ).find( ( found ) => found !== undefined );
	const front = Number( site.option( 'page_on_front' ) );
	if ( site.option( 'show_on_front' ) !== 'page' || ! front ) {
		const template = pick( [ 'front-page', 'home', 'index' ] );
		return template && { template };
	}
	const [ page ] = site.query< { title: string; slug: string; content: string } >(
		`SELECT post_title AS title, post_name AS slug, post_content AS content FROM ${ site.prefix }posts WHERE ID = ? AND post_type = 'page'`,
		front
	);
	if ( ! page ) {
		return undefined;
	}
	const [ custom ] = site.query< { value: string } >(
		`SELECT meta_value AS value FROM ${ site.prefix }postmeta WHERE post_id = ? AND meta_key = '_wp_page_template'`,
		front
	);
	const template = pick( [
		'front-page',
		...( custom?.value && custom.value !== 'default' ? [ custom.value ] : [] ),
		...( page.slug ? [ `page-${ page.slug }` ] : [] ),
		`page-${ front }`,
		'page',
		'singular',
		'index',
	] );
	return template && { template, page: { id: front, title: page.title, content: page.content } };
}

/** A static front page whose template never renders its content. */
async function frontPageContentProblems( sitePath: string ) {
	return readWordPressSite( sitePath, ( site ) => {
		const templates = readThemeTemplates( site );
		const front = readFrontPage( site, templates );
		if ( ! front?.page ) {
			return [];
		}
		const { template, page } = front;
		const { content, unread } = templates.expand( template.content );
		if ( unread || POST_CONTENT.test( content ) ) {
			return [];
		}
		const where =
			template.slug === 'front-page'
				? 'at the front page whatever Settings → Reading picks (get_front_page_template in wp-includes/template.php)'
				: 'at the front page (the page template hierarchy, get_page_template in wp-includes/template.php)';
		return [
			`WordPress renders ${ template.source } ${ where }, and it has no core/post-content block, the only block that renders the page shown (wp-includes/blocks/post-content.php), so page ${ page.id } "${ page.title }", the front page Settings → Reading picks, never shows, and edits to it change nothing on the site. The Theme Directory requires a theme to show the content the front page setting picks (${ REQUIREMENT }). Render the page with <!-- wp:post-content /--> in the template, or move what the template holds into the page.`,
		];
	} );
}

export const frontPageTemplate = problemSource( 'front page template', frontPageContentProblems );
