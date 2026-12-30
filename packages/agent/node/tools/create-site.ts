import {
	SITE_FILE_ACCESS_ALL_FILES,
	SITE_FILE_ACCESS_SITE_DIRECTORY,
} from '@studio/common/lib/site-file-access';
import { RecommendedPHPVersion, SupportedPHPVersions } from '@studio/common/types/php-versions';
import { __ } from '@wordpress/i18n';
import os from 'node:os';
import path from 'node:path';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { readSiteFacts } from '../site-facts';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

function defaultFolder( sitesRoot: string, name: string ): string {
	const slug = name
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-|-$/g, '' );
	if ( ! slug ) {
		throw new Error( 'Site name must contain at least one ASCII letter or digit (a-z, 0-9).' );
	}
	return path.join( sitesRoot, slug );
}

function folderPath( folder: string ): string {
	const expanded = folder.replace( /^~(?=$|[\\/])/, os.homedir() );
	if ( ! path.isAbsolute( expanded ) ) {
		throw new Error( `The site folder must be an absolute path, not "${ folder }".` );
	}
	return path.normalize( expanded );
}

export const createSiteTool = defineTool(
	'site_create',
	'Creates a new WordPress site, empty or from a Blueprint. Automatically sets up the site directory, installs WordPress, registers the site, and starts the server. Returns the site URL and credentials.',
	{
		name: Type.String( { description: 'The name for the new site (e.g., "My Coffee Shop")' } ),
		blueprint: Type.Optional(
			Type.String( {
				description:
					'A Blueprint to create the site from: its URL (a JSON file or a .zip bundle), the path of a Blueprint file, folder or .zip on this computer, or a Blueprint Library slug. Set it when the user gives a Blueprint or a link to one.',
			} )
		),
		path: Type.Optional(
			Type.String( {
				description:
					'The absolute path of an empty folder for the site. Defaults to a folder named after the site in the Studio sites folder. Set it only when the user asks for a folder.',
			} )
		),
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
		fileAccess: Type.Optional(
			Type.Enum( [ SITE_FILE_ACCESS_ALL_FILES, SITE_FILE_ACCESS_SITE_DIRECTORY ], {
				description: `Which files the site's PHP can read and write: "${ SITE_FILE_ACCESS_ALL_FILES }" (the default) or "${ SITE_FILE_ACCESS_SITE_DIRECTORY }" for its own folder only. Set it only when the user asks to limit what the site can reach.`,
			} )
		),
		domain: Type.Optional(
			Type.String( {
				description:
					'A custom local domain for the site, such as "mysite.local", instead of a localhost address. Adding it asks the user for their computer password. Set it only when the user asks for a domain, or when the Blueprint needs one (multisite).',
			} )
		),
		https: Type.Optional(
			Type.Boolean( {
				description:
					'Serves the custom domain over HTTPS. Needs `domain`. Set it only when the user asks for HTTPS.',
			} )
		),
		adminUsername: Type.Optional(
			Type.String( {
				description:
					'The admin username. Defaults to the one the Blueprint sets, or "admin". Set it only when the user asks for one.',
			} )
		),
		adminEmail: Type.Optional(
			Type.String( {
				description:
					'The admin email address. Defaults to "admin@localhost.com". Set it only when the user gives one.',
			} )
		),
	},
	async ( args, context ) => {
		try {
			if ( args.https && ! args.domain ) {
				throw new Error( 'HTTPS needs a custom domain: pass `domain` too.' );
			}
			const host = context.host;
			const sitePath = args.path
				? folderPath( args.path )
				: defaultFolder( host.sitesRoot, args.name );
			await host.sites.create( args.name, sitePath, context.onProgress, {
				wpVersion: args.wpVersion,
				phpVersion: args.phpVersion,
				blueprint: args.blueprint,
				fileAccess: args.fileAccess,
				customDomain: args.domain,
				enableHttps: args.https,
				adminUsername: args.adminUsername,
				adminEmail: args.adminEmail,
			} );

			const site = await context.host.sites.resolve( sitePath );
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
							username: site.adminUsername ?? 'admin',
							password: site.adminPassword,
							phpVersion: site.phpVersion,
							facts: await readSiteFacts( site.path ),
						},
						null,
						2
					)
				),
				details: { createdSite: site.path },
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
			throw new ToolError(
				`Failed to create site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet:
			'Create a new WordPress site, empty or from a Blueprint (handles everything automatically; takes a folder, versions, domain and admin details when the user asks for them)',
		title: () => __( 'Create a site' ),
		annotations: LOCAL_CHANGE,
	}
);
