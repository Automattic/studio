import {
	SITE_FILE_ACCESS_ALL_FILES,
	SITE_FILE_ACCESS_SITE_DIRECTORY,
} from '@studio/common/lib/site-file-access';
import { DEFAULT_SITE_PHP_WORKERS } from '@studio/common/lib/site-php-workers';
import { WP_ENVIRONMENT_TYPES } from '@studio/common/lib/wp-environment-type';
import { SupportedPHPVersions } from '@studio/common/types/php-versions';
import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const setSiteTool = defineTool(
	'site_set',
	"Changes a local site's settings: its name, address, PHP and WordPress versions, debugging, and admin details. A running site restarts when a change needs it. Returns the site's details after the change.",
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
		name: Type.Optional(
			Type.String( { description: 'A new name for the site. Set it only when the user asks.' } )
		),
		phpVersion: Type.Optional(
			Type.Enum( SupportedPHPVersions, {
				description: 'The PHP version to switch to. Set it only when the user asks for one.',
			} )
		),
		wpVersion: Type.Optional(
			Type.String( {
				description:
					'The WordPress version to switch to: "auto-update" keeps the site on the latest release, "nightly", or a pinned version (e.g., "6.4", "6.4.1"). Set it only when the user asks for one.',
			} )
		),
		domain: Type.Optional(
			Type.String( {
				description:
					'A custom local domain for the site, such as "mysite.local", instead of a localhost address; an empty string removes it. Changing it asks the user for their computer password. Set it only when the user asks.',
			} )
		),
		https: Type.Optional(
			Type.Boolean( {
				description:
					'Serves the site’s custom domain over HTTPS, or stops it with false. Set it only when the user asks.',
			} )
		),
		port: Type.Optional(
			Type.Integer( {
				description: 'The local port the site runs on. Set it only when the user asks for a port.',
			} )
		),
		debugLog: Type.Optional(
			Type.Boolean( {
				description:
					'Turns WP_DEBUG_LOG on or off: PHP errors and notices go to wp-content/debug.log. Set it when the user asks, or to find the cause of an error on the site.',
			} )
		),
		debugDisplay: Type.Optional(
			Type.Boolean( {
				description:
					'Turns WP_DEBUG_DISPLAY on or off: PHP errors and notices show on the site’s pages. Set it only when the user asks.',
			} )
		),
		scriptDebug: Type.Optional(
			Type.Boolean( {
				description:
					'Turns SCRIPT_DEBUG on or off: WordPress loads unminified scripts and styles. Set it only when the user asks.',
			} )
		),
		xdebug: Type.Optional(
			Type.Boolean( {
				description:
					'Turns Xdebug on or off, for stepping through PHP in a debugger. Only one site can have it at a time. Set it only when the user asks.',
			} )
		),
		environmentType: Type.Optional(
			Type.Enum( WP_ENVIRONMENT_TYPES, {
				description:
					'WP_ENVIRONMENT_TYPE, which some plugins read to behave differently. Set it only when the user asks.',
			} )
		),
		fileAccess: Type.Optional(
			Type.Enum( [ SITE_FILE_ACCESS_ALL_FILES, SITE_FILE_ACCESS_SITE_DIRECTORY ], {
				description: `Which files the site's PHP can read and write: "${ SITE_FILE_ACCESS_ALL_FILES }" or "${ SITE_FILE_ACCESS_SITE_DIRECTORY }" for its own folder only. Set it only when the user asks.`,
			} )
		),
		phpWorkers: Type.Optional(
			Type.Integer( {
				minimum: 1,
				maximum: 64,
				description: `How many requests the site serves at once (default ${ DEFAULT_SITE_PHP_WORKERS }). Set it only when the user asks.`,
			} )
		),
		adminUsername: Type.Optional(
			Type.String( { description: 'A new admin username. Set it only when the user asks.' } )
		),
		adminEmail: Type.Optional(
			Type.String( { description: 'A new admin email address. Set it only when the user asks.' } )
		),
	},
	async ( { nameOrPath, domain, https, ...settings }, context ) => {
		try {
			const site = await context.host.sites.resolve( nameOrPath );
			await context.host.sites.set(
				site,
				{ ...settings, customDomain: domain, enableHttps: https },
				context.onProgress
			);
			const updated = await context.host.sites.resolve( site.path );
			const status = await context.host.sites.status( updated );
			return textResult( JSON.stringify( { name: updated.name, ...status }, null, 2 ) );
		} catch ( error ) {
			throw new ToolError(
				`Failed to change site settings: ${
					error instanceof Error ? error.message : String( error )
				}`,
				error
			);
		}
	},
	{
		promptSnippet:
			"Change a local site's settings (name, domain, port, PHP and WordPress versions, debugging, admin details)",
		title: () => __( 'Change site settings' ),
		annotations: LOCAL_CHANGE,
	}
);
