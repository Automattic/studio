/**
 * Links in the header and footer to a section of the home page by its anchor
 * alone ("#services"). The header and footer render on every page, and a bare
 * anchor points into the page it is on, so on every page but the home page the
 * link goes nowhere.
 */
import { readFrontPage } from '@studio/agent/node/front-page-template';
import { readWordPressSite } from '@studio/agent/node/site-database';
import { readThemeTemplates } from '@studio/agent/node/site-templates';
import { problemSource } from '@studio/agent/node/problem-source';

// The templates other pages render with, whose anchors are not the home page's alone.
const OTHER_TEMPLATES = [ 'page', 'single', 'singular', 'archive', 'search', '404', 'index' ];

function anchorLinks( markup: string ): string[] {
	const links = [
		...markup.matchAll( /\bhref=["']#([^"'\s]+)["']/g ),
		...markup.matchAll( /"url":"#([^"\\\s]+)"/g ),
	].map( ( match ) => match[ 1 ] );
	return [ ...new Set( links ) ];
}

function anchors( markup: string ): Set< string > {
	return new Set(
		[
			...markup.matchAll( /\bid=["']([^"'\s]+)["']/g ),
			...markup.matchAll( /"anchor":"([^"\\]+)"/g ),
		].map( ( match ) => match[ 1 ] )
	);
}

async function homeOnlyAnchorProblems( sitePath: string ) {
	return readWordPressSite( sitePath, ( site ) => {
		const templates = readThemeTemplates( site );
		const front = readFrontPage( site, templates );
		if ( ! front ) {
			return [];
		}
		const parts = templates.headerAndFooter().map( ( part ) => ( {
			...part,
			content: templates.expand( part.content ).content,
		} ) );
		const home = anchors(
			templates.expand( `${ front.template.content }\n${ front.page?.content ?? '' }` ).content
		);
		const elsewhere = anchors(
			[
				...parts.map( ( part ) => part.content ),
				...OTHER_TEMPLATES.filter( ( slug ) => slug !== front.template.slug ).map(
					( slug ) => templates.expand( templates.template( slug )?.content ?? '' ).content
				),
			].join( '\n' )
		);
		const homeName = front.page
			? `the home page (page ${ front.page.id } "${ front.page.title }")`
			: 'the home page';
		return parts.flatMap( ( part ) => {
			const links = anchorLinks( part.content ).filter(
				( anchor ) => home.has( anchor ) && ! elsewhere.has( anchor )
			);
			return links.length
				? [
						`${ part.source } links to ${ links
							.map( ( anchor ) => `"#${ anchor }"` )
							.join( ', ' ) }, which only ${ homeName } has. The ${
							part.slug.startsWith( 'footer' ) ? 'footer' : 'header'
						} renders on every page, and a link to an anchor alone points into the page it is on, so on every other page ${
							links.length === 1 ? 'it goes' : 'they go'
						} nowhere. Link to the home page's section instead, as "/#${ links[ 0 ] }".`,
				  ]
				: [];
		} );
	} );
}

export const sectionLinks = problemSource( 'section links', homeOnlyAnchorProblems );
