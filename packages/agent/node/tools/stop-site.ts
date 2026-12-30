import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const stopSiteTool = defineTool(
	'site_stop',
	'Stops a running WordPress site by name or path.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			await context.host.sites.stop( site, context.onProgress );
			return textResult( `Site "${ site.name }" stopped.` );
		} catch ( error ) {
			throw new ToolError(
				`Failed to stop site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet: 'Stop a running site',
		title: () => __( 'Stop a site' ),
		annotations: LOCAL_CHANGE,
	}
);
