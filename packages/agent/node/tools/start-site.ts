import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const startSiteTool = defineTool(
	'site_start',
	'Starts a WordPress site by name or path. The site must already exist in Studio.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			await context.host.sites.start( site, context.onProgress, context.signal );
			return textResult( `Site "${ site.name }" started at ${ site.url }` );
		} catch ( error ) {
			throw new ToolError(
				`Failed to start site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet: 'Start a stopped site',
		title: () => __( 'Start a site' ),
		annotations: LOCAL_CHANGE,
	}
);
