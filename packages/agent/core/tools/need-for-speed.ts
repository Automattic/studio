import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { openSite, runSiteWpCli } from '@studio/agent/core/site-access';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';
import { ToolError } from './tool-error';

// Whether visitors get a login or coming soon page: 1 for a private or coming soon site on
// WordPress.com, whose private sites on Atomic can have a stale `blog_public`, or WooCommerce's
// Coming soon for the whole site. Other plugins' modes aren't known here.
const HIDDEN_FROM_VISITORS = `echo (int) (
	( defined( 'AT_PRIVACY_MODEL' ) && 'wp_uploads' === AT_PRIVACY_MODEL )
	|| -1 === (int) get_option( 'blog_public' )
	|| 1 === (int) get_option( 'wpcom_public_coming_soon' )
	|| ( class_exists( 'WooCommerce' ) && 'yes' === get_option( 'woocommerce_coming_soon' ) && 'yes' !== get_option( 'woocommerce_store_pages_only' ) )
);`;

export const auditPerformanceTool = defineTool(
	'need_for_speed',
	'Measures frontend performance metrics for a WordPress site page. Returns Core Web Vitals ' +
		'(TTFB, FCP, LCP, CLS), page weight, DOM size, request count, and a breakdown of JS, CSS, ' +
		'image, and font assets. The site must be running. ' +
		'CALL ONLY ON EXPLICIT USER REQUEST — when the user asks for a performance audit, mentions ' +
		'speed / Core Web Vitals / Lighthouse, or invokes /need-for-speed. Do NOT call this as part of a ' +
		'normal "build a site" or "design a page" workflow.',
	{
		nameOrPath: Type.String( {
			description: 'The site name or file system path — the site must be running',
		} ),
		path: Type.Optional(
			Type.String( {
				description: 'URL path to audit (e.g., "/", "/about", "/wp-admin/"). Defaults to "/".',
			} )
		),
		signedIn: Type.Optional(
			Type.Boolean( {
				description:
					"Load the page as the site's administrator. Set it only when the result's url, status and title show that visitors get a login, coming soon or maintenance page instead of the page. wp-admin pages, and live sites known to be private or coming soon, load signed in without it.",
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await openSite( context, args.nameOrPath );
			const siteUrl = site.url;
			const urlPath = args.path ?? '/';

			context.onProgress( `Auditing performance of ${ siteUrl }${ urlPath }…` );

			const signedIn =
				args.signedIn ||
				urlPath.startsWith( '/wp-admin' ) ||
				( !! context.liveSite &&
					( await runSiteWpCli( site, [ 'eval', HIDDEN_FROM_VISITORS ] ) ).trim().endsWith( '1' ) );
			const result = await pageJobs.auditPerformance( siteUrl, urlPath, {
				signIn: signedIn ? site.signIn : undefined,
				siteCertificate: site.siteCertificate,
			} );

			if ( result.error ) {
				context.onProgress( `Audit failed: ${ result.error.slice( 0, 80 ) }` );
				throw new Error( `Performance audit failed: ${ result.error }` );
			}

			context.onProgress( `Audit complete for ${ urlPath }` );

			return textResult(
				JSON.stringify(
					{
						...result,
						...( context.liveSite && { measuredAs: signedIn ? 'administrator' : 'visitor' } ),
						...( context.liveSite &&
							signedIn && {
								note: "Measured signed in as the site's administrator: the page skips the site's page cache and shows the toolbar, so TTFB and page weight are higher than visitors will get.",
							} ),
					},
					null,
					2
				)
			);
		} catch ( error ) {
			throw new ToolError(
				`Performance audit failed: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		title: () => __( 'Measure page performance' ),
		annotations: READ_ONLY,
		promptSnippet:
			'Measure frontend performance metrics (TTFB, FCP, LCP, CLS, page weight, DOM size, JS/CSS/image/font asset breakdown) for a running site. Use this to identify performance bottlenecks and guide optimization.',
	}
);
