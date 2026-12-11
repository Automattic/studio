import { RecommendedPHPVersion, SupportedPHPVersions } from '@studio/common/types/php-versions';
import { __ } from '@wordpress/i18n';
import path from 'node:path';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import { readSiteFacts } from '../site-facts';
import { textResult } from './utils';

export const createSiteTool = defineTool(
	'site_create',
	'Creates a new WordPress site. Automatically sets up the site directory, installs WordPress, registers the site, and starts the server. Returns the site URL and credentials.',
	{
		name: Type.String( { description: 'The name for the new site (e.g., "My Coffee Shop")' } ),
		wpVersion: Type.Optional(
			Type.String( {
				description:
					'WordPress version: "auto-update" (the default) keeps the site on the latest release, "nightly", or a pinned version (e.g., "6.4", "6.4.1"). Set it only when the user asks for a version.',
			} )
		),
		phpVersion: Type.Optional(
			Type.Enum( SupportedPHPVersions, {
				description: `PHP version. Defaults to ${ RecommendedPHPVersion }. Set it only when the user asks for a version.`,
			} )
		),
	},
	async ( args, context ) => {
		try {
			const slug = args.name
				.toLowerCase()
				.replace( /[^a-z0-9]+/g, '-' )
				.replace( /^-|-$/g, '' );
			if ( ! slug ) {
				throw new Error( 'Site name must contain at least one ASCII letter or digit (a-z, 0-9).' );
			}
			const host = context.host;
			await host.sites.create( args.name, path.join( host.sitesRoot, slug ), context.onProgress, {
				wpVersion: args.wpVersion,
				phpVersion: args.phpVersion,
			} );

			const site = await context.host.sites.resolve( args.name );
			const url = site.url;
			await context.host.selectSite?.( {
				id: site.id,
				name: site.name,
				path: site.path,
				running: true,
			} );
			return {
				...textResult(
					JSON.stringify(
						{
							id: site.id,
							name: site.name,
							path: site.path,
							url,
							adminUrl: `${ url }/wp-admin`,
							username: 'admin',
							password: site.adminPassword,
							phpVersion: site.phpVersion,
							facts: await readSiteFacts( site.path ),
						},
						null,
						2
					)
				),
				studioArtifacts: [
					{
						type: 'site-preview',
						widgetProps: {
							path: '/',
							siteId: site.id,
							siteName: site.name,
							sitePath: site.path,
							url,
						},
					},
				],
			};
		} catch ( error ) {
			throw new Error(
				`Failed to create site: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet:
			'Create a new WordPress site (name only — handles everything automatically; takes a WordPress and PHP version when the user asks for one)',
		title: () => __( 'Create a site' ),
		annotations: LOCAL_CHANGE,
	}
);
