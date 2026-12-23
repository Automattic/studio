import { __ } from '@wordpress/i18n';
import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { runPreviewCommand } from './preview-helpers';

export const deletePreviewTool = defineTool(
	'preview_delete',
	'Deletes a WordPress.com preview site by hostname or URL. Requires WordPress.com authentication.',
	{
		host: Type.String( {
			description: 'The preview hostname or URL to delete, for example "site.wordpress.com"',
		} ),
	},
	async ( args, context ) => {
		const normalizedHost = normalizeHostname( args.host );
		return runPreviewCommand( async () => {
			await context.host.previews.delete( normalizedHost, context.onProgress, context.tracks );
			return `Preview site "${ normalizedHost }" deleted.`;
		}, 'Failed to delete preview site' );
	},
	{
		promptSnippet: 'Delete a preview site by hostname',
		title: () => __( 'Delete a preview site' ),
		annotations: REMOTE_OVERWRITE,
	}
);
