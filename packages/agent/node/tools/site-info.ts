import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

export const getSiteInfoTool = defineTool(
	'site_info',
	'Gets detailed information about a specific WordPress site by name or path, including its running status, URL, PHP version, admin username, and emailPath: the folder where WordPress Studio saves each email the site sends, as an .eml file.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			return textResult( JSON.stringify( await context.host.sites.status( site ), null, 2 ) );
		} catch ( error ) {
			throw new Error(
				`Failed to get site info: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet: 'Get details about a specific site (path, URL, admin username, running status)',
		title: () => __( 'Get site details' ),
		annotations: READ_ONLY,
	}
);
