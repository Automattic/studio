import { Type } from 'typebox';
import { checkPageUrl, isStudioSiteUrl, sitePageUrl } from '@studio/agent/core/page-urls';
import { defineTool, READ_ONLY } from '@studio/agent/core/tools/define-tool';
import { MAX_MATCHES } from './page-query';
import { VIEWPORTS } from '@studio/agent/core/tools/screenshot-helpers';
import { queryPage } from '@studio/agent/node/page-inspection';
import { textResult } from '@studio/agent/core/tools/utils';
import { failsAs } from '@studio/agent/node/wp-eval';

const MAX_SELECTORS = 12;

export const queryPageTool = defineTool(
	'query_page',
	'Loads a page in a browser, as a visitor or signed in as the site’s administrator, and describes the elements CSS selectors match, ' +
		`up to ${ MAX_MATCHES } per selector with the count of all: each one's text, link, image source, form field name, ` +
		'position and size or why it is not shown, text color, the color behind it and their contrast ratio, font, display, position, margin, padding and gap, ' +
		'all as the browser computes them after the page’s styles and scripts. ' +
		'`html: true` adds the start of each match’s markup. `scrollTo` scrolls the page down that many pixels first. ' +
		'Answers the HTTP status and the address the page ended up at. Takes no screenshot.',
	{
		url: Type.Optional(
			Type.String( {
				description: 'The absolute URL of the page. When set, `nameOrPath` and `path` are ignored.',
			} )
		),
		nameOrPath: Type.Optional(
			Type.String( {
				description:
					'Local site name or file system path. Used only when `url` is omitted; the site must be running.',
			} )
		),
		path: Type.Optional(
			Type.String( {
				description: 'Site-relative path with `nameOrPath`, as "/about". Defaults to "/".',
			} )
		),
		selectors: Type.Array( Type.String(), {
			minItems: 1,
			maxItems: MAX_SELECTORS,
			description: 'CSS selectors, as document.querySelectorAll() takes them.',
		} ),
		viewport: Type.Optional(
			Type.Enum( [ 'desktop', 'mobile', 'all' ], {
				description: `The viewport: desktop (${ VIEWPORTS.desktop.width }px wide), mobile (${ VIEWPORTS.mobile.width }px), or all for both. Defaults to desktop.`,
			} )
		),
		signedIn: Type.Optional(
			Type.Boolean( {
				description:
					'Load a local Studio site’s page signed in as its administrator. Defaults to false, a visitor.',
			} )
		),
		scrollTo: Type.Optional( Type.Number( { minimum: 0, description: 'Pixels to scroll down.' } ) ),
		html: Type.Optional(
			Type.Boolean( { description: 'Add the start of each match’s markup. Defaults to false.' } )
		),
	},
	( args, context ) =>
		failsAs( 'Query failed', async () => {
			let url = args.url?.trim();
			if ( ! url ) {
				const nameOrPath = args.nameOrPath?.trim();
				if ( ! nameOrPath ) {
					throw new Error( 'Provide either `url` or `nameOrPath`.' );
				}
				url = sitePageUrl( ( await context.host.sites.resolve( nameOrPath ) ).url, args.path );
			}
			const siteCertificate = await isStudioSiteUrl( url, context.host );
			if ( args.signedIn && ! siteCertificate ) {
				throw new Error( '`signedIn` signs in to a local Studio site only.' );
			}
			const allowUrl = await checkPageUrl( url, context.host );
			const viewports =
				args.viewport === 'all'
					? ( [ 'desktop', 'mobile' ] as const )
					: [ args.viewport ?? 'desktop' ];
			context.onProgress( `Querying ${ url }…` );
			const results = await Promise.all(
				viewports.map( async ( viewport ) => {
					const result = await queryPage( url, VIEWPORTS[ viewport ], args.selectors, {
						signIn: args.signedIn,
						scrollTo: args.scrollTo,
						html: args.html,
						allowUrl,
						siteCertificate,
					} );
					const { width, height } = VIEWPORTS[ viewport ];
					const scrolled = args.scrollTo ? `, scrolled ${ args.scrollTo }px` : '';
					return [
						`${ viewport } ${ width }x${ height }${ scrolled }: ${ result.url } answered ${ result.status }`,
						...result.lines.map( ( line ) => `  ${ line }` ),
					].join( '\n' );
				} )
			);
			return textResult( results.join( '\n\n' ) );
		} ),
	{
		annotations: READ_ONLY,
		settlesPendingWork: true,
	}
);
