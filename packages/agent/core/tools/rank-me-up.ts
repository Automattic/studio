import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { openSite } from '@studio/agent/core/site-access';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';
import { ToolError } from './tool-error';

export const auditSeoTool = defineTool(
	'rank_me_up',
	'Runs an on-page SEO audit on a WordPress site page. Returns title and meta description, ' +
		'canonical/robots/viewport tags, Open Graph and Twitter cards, heading structure, image alt-text ' +
		'coverage, internal/external link counts, JSON-LD structured data, and robots.txt/sitemap.xml ' +
		'availability. The site must be running. ' +
		'CALL ONLY ON EXPLICIT USER REQUEST — when the user asks for an SEO audit, mentions ' +
		'meta tags / OpenGraph / sitemap / search visibility, or invokes /rank-me-up. Do NOT call this as ' +
		'part of a normal "build a site" or "design a page" workflow.',
	{
		nameOrPath: Type.String( {
			description: 'The site name or file system path — the site must be running',
		} ),
		path: Type.Optional(
			Type.String( {
				description: 'URL path to audit (e.g., "/", "/about"). Defaults to "/".',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await openSite( context, args.nameOrPath );
			const siteUrl = site.url;
			const urlPath = args.path ?? '/';

			context.onProgress( `Auditing SEO of ${ siteUrl }${ urlPath }…` );

			const result = await pageJobs.auditSeo( siteUrl, urlPath, {
				signIn: context.liveSite ? site.signIn : undefined,
				siteCertificate: site.siteCertificate,
			} );

			if ( result.error ) {
				context.onProgress( `Audit failed: ${ result.error.slice( 0, 80 ) }` );
				throw new Error( `SEO audit failed: ${ result.error }` );
			}

			context.onProgress( `SEO audit complete for ${ urlPath }` );

			return textResult( JSON.stringify( result, null, 2 ) );
		} catch ( error ) {
			throw new ToolError(
				`SEO audit failed: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		title: () => __( 'Audit page SEO' ),
		annotations: READ_ONLY,
		promptSnippet:
			'Run an on-page SEO audit (title/meta tags, headings, image alt text, OpenGraph/Twitter cards, JSON-LD structured data, robots.txt and sitemap.xml availability) for a running site. Use this to identify on-page SEO issues and guide fixes.',
	}
);
