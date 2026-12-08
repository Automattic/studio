import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { getHeadlessDetails } from '@studio/agent/node/headless';
import { defineTool, READ_ONLY } from './define-tool';
import { dataResult } from './utils';

export const getSiteInfoTool = defineTool(
	'site_info',
	'Gets detailed information about a specific WordPress site by name or path, including its running status, URL, PHP version, admin username, and emailPath: the folder where WordPress Studio saves each email the site sends, as an .eml file. ' +
		'For a headless site it also reports the frontend project (folder, URL, framework) and the WordPress API endpoints the frontend reads.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const status = await context.host.sites.status( site );
			const headless = getHeadlessDetails( site );
			return dataResult(
				{
					...status,
					headless: Boolean( headless ),
					...( headless ? { frontend: headless } : {} ),
				},
				2
			);
		} catch ( error ) {
			throw new Error(
				`Failed to get site info: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet:
			'Get details about a specific site (path, URL, admin username, running status; frontend and API endpoints for a headless site)',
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
			headless: Type.Boolean(),
			frontend: Type.Optional(
				Type.Object(
					{
						frontendUrl: Type.String(),
						frontendPath: Type.String(),
						framework: Type.Optional( Type.String() ),
						kind: Type.String(),
						api: Type.String(),
						wordpressUrl: Type.String(),
						restBase: Type.String(),
						graphqlUrl: Type.Optional( Type.String() ),
					},
					{ description: 'Headless sites only: the frontend project and the API it reads.' }
				)
			),
		} ),
		annotations: READ_ONLY,
	}
);
