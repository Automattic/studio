import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { openSite } from '@studio/agent/core/site-access';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';
import { ToolError } from './tool-error';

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
	},
	async ( args, context ) => {
		try {
			const site = await openSite( context, args.nameOrPath );
			const siteUrl = site.url;
			const urlPath = args.path ?? '/';

			context.onProgress( `Auditing performance of ${ siteUrl }${ urlPath }…` );

			// A live site's pages open as its administrator, as take_screenshot's do.
			const result = await pageJobs.auditPerformance( siteUrl, urlPath, {
				signIn: context.liveSite || urlPath.startsWith( '/wp-admin' ) ? site.signIn : undefined,
				siteCertificate: site.siteCertificate,
			} );

			if ( result.error ) {
				context.onProgress( `Audit failed: ${ result.error.slice( 0, 80 ) }` );
				throw new Error( `Performance audit failed: ${ result.error }` );
			}

			context.onProgress( `Audit complete for ${ urlPath }` );

			return textResult(
				JSON.stringify(
					context.liveSite
						? {
								...result,
								note: "Measured signed in as the site's administrator: the page skips the site's page cache and shows the toolbar, so TTFB and page weight are higher than visitors get.",
						  }
						: result,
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
