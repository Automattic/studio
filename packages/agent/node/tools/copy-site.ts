import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { ToolError } from '@studio/agent/core/tools/tool-error';
import { textResult } from '@studio/agent/core/tools/utils';

export const copySiteTool = defineTool(
	'site_copy',
	'Duplicates a local WordPress site: a new site with the same files, database and admin account, named "<site> Copy". The copy is stopped: site_start starts it.',
	{
		nameOrPath: Type.String( { description: 'The local site name or file system path' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const copy = await context.host.sites.copy( site, context.onProgress );
			return textResult( `Duplicated "${ site.name }" as "${ copy.name }" in ${ copy.path }.` );
		} catch ( error ) {
			throw new ToolError(
				`Failed to duplicate site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet: 'Duplicate a local site',
		title: () => __( 'Duplicate a site' ),
		annotations: LOCAL_CHANGE,
	}
);
