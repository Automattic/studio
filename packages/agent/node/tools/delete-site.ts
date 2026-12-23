import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const deleteSiteTool = defineTool(
	'site_delete',
	'Deletes a WordPress site by name or path. Removes the site and its chats from Studio, this chat too when it belongs to the site, and optionally moves site files to trash.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
		deleteFiles: Type.Optional(
			Type.Boolean( {
				description: 'Move site files to trash. Defaults to true. Set to false to keep files.',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const { warnings } = await context.host.sites.delete(
				site,
				args.deleteFiles ?? true,
				context.onProgress
			);
			return textResult( [ `Site "${ site.name }" deleted.`, ...warnings ].join( '\n' ) );
		} catch ( error ) {
			throw new ToolError(
				`Failed to delete site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet: 'Delete a site and its chats from Studio and optionally move its files to trash',
		title: () => __( 'Delete a site' ),
		annotations: LOCAL_OVERWRITE,
		confirmation: async ( args, host ) => {
			const site = await host.sites.resolve( args.nameOrPath );
			return sprintf(
				args.deleteFiles ?? true
					? // translators: %s is the name of a site.
					  __( 'Delete the site "%s" and its chats, and move its files to the trash?' )
					: // translators: %s is the name of a site.
					  __(
							'Remove the site "%s" and its chats from WordPress Studio? Its files stay on your computer.'
					  ),
				site.name
			);
		},
	}
);
