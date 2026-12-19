import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, READ_ONLY } from '@studio/agent/core/tools/define-tool';
import { readSiteFacts } from '../site-facts';
import { dataResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const getSiteInfoTool = defineTool(
	'site_info',
	'Gets detailed information about a specific WordPress site by name or path, including its running status, URL, PHP version, admin username, and emailPath: the folder where WordPress Studio saves each email the site sends, as an .eml file.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			// Facts read from a local site's own files and database (site-facts.ts).
			const facts = site.path ? await readSiteFacts( site.path ) : [];
			return dataResult( { ...( await context.host.sites.status( site ) ), facts }, 2 );
		} catch ( error ) {
			throw new ToolError(
				`Failed to get site info: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet: 'Get details about a specific site (path, URL, admin username, running status)',
		title: () => __( 'Get site details' ),
		outputSchema: Type.Object( {
			url: Type.String(),
			path: Type.String(),
			emailPath: Type.String(),
			running: Type.Boolean(),
			phpVersion: Type.String(),
			fileAccess: Type.String(),
			xdebug: Type.Boolean(),
			adminUsername: Type.String(),
			autoLoginUrl: Type.Optional(
				Type.String( { description: 'Logs into wp-admin. Only while the site runs.' } )
			),
			wpVersion: Type.Optional( Type.String() ),
			adminEmail: Type.Optional( Type.String() ),
		} ),
		annotations: READ_ONLY,
	}
);
