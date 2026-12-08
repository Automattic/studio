import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { getSiteRenderUrl } from '@studio/agent/node/headless';
import { auditPerformance } from '@studio/agent/node/performance-audit';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

export const auditPerformanceTool = defineTool(
	'need_for_speed',
	'Measures frontend performance metrics for a WordPress site page. Returns Core Web Vitals ' +
		'(TTFB, FCP, LCP, CLS), page weight, DOM size, request count, and a breakdown of JS, CSS, ' +
		'image, and font assets. The site must be running. On a headless site it audits the frontend. ' +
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
			const site = await context.host.sites.resolve( args.nameOrPath );
			const siteUrl = getSiteRenderUrl( site );
			const urlPath = args.path ?? '/';

			context.onProgress( `Auditing performance of ${ siteUrl }${ urlPath }…` );

			const result = await auditPerformance( siteUrl, urlPath );

			if ( result.error ) {
				context.onProgress( `Audit failed: ${ result.error.slice( 0, 80 ) }` );
				throw new Error( `Performance audit failed: ${ result.error }` );
			}

			context.onProgress( `Audit complete for ${ urlPath }` );

			return textResult( JSON.stringify( result, null, 2 ) );
		} catch ( error ) {
			throw new Error(
				`Performance audit failed: ${ error instanceof Error ? error.message : String( error ) }`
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
