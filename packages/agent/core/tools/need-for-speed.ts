import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { pageJobs } from '@studio/agent/core/page-jobs';
import type { AuditResult } from '@studio/agent/core/performance-audit';
import { openSite } from '@studio/agent/core/site-access';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';
import { ToolError } from './tool-error';

export const auditPerformanceTool = defineTool(
	'need_for_speed',
	'Measures synthetic page-load timings (TTFB, FCP, LCP, load-time CLS), the LCP element, shifted elements, blocking resources and asset sizes on a running site. ' +
		'Use the need-for-speed skill for diagnosis, optimization and verification. ' +
		'CALL ONLY ON EXPLICIT USER REQUEST — when the user asks for a performance audit, mentions ' +
		'speed / Core Web Vitals / Lighthouse, or invokes /need-for-speed. Do NOT call this as part of a ' +
		'normal "build a site" or "design a page" workflow.',
	{
		nameOrPath: Type.String( {
			description: 'The site name or file system path — the site must be running',
		} ),
		viewport: Type.Optional(
			Type.Enum( [ 'desktop', 'mobile', 'all' ], {
				description:
					'Desktop (default), mobile or both viewport sizes. No CPU or network throttling.',
			} )
		),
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

			const viewports: AuditResult[ 'viewport' ][] =
				args.viewport === 'all' ? [ 'mobile', 'desktop' ] : [ args.viewport ?? 'desktop' ];
			const results: AuditResult[] = [];
			// Measure sequentially so the loads don't compete for the same resources.
			for ( const viewport of viewports ) {
				context.signal?.throwIfAborted();
				context.onProgress( `Auditing ${ viewport } performance of ${ siteUrl }${ urlPath }…` );
				try {
					results.push(
						await pageJobs.auditPerformance( siteUrl, urlPath, {
							signIn: site.signIn,
							siteCertificate: site.siteCertificate,
							viewport,
						} )
					);
				} catch ( error ) {
					results.push( {
						viewport,
						url: siteUrl + urlPath,
						timestamp: new Date().toISOString(),
						metrics: null,
						error: error instanceof Error ? error.message : String( error ),
					} );
				}
			}
			if ( results.every( ( result ) => result.error ) ) {
				throw new Error(
					results.map( ( result ) => result.viewport + ': ' + result.error ).join( ', ' )
				);
			}
			const result =
				args.viewport === 'all'
					? Object.fromEntries( results.map( ( run ) => [ run.viewport, run ] ) )
					: results[ 0 ];
			return textResult( JSON.stringify( result ) );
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
		settlesPendingWork: true,
		promptSnippet:
			'For explicit performance requests only, follow the need-for-speed skill and measure a running page on mobile and desktop.',
	}
);
