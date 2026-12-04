import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { confirmAction } from './confirm-action';
import { defineTool, REMOTE_OVERWRITE } from './define-tool';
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
		const url = `https://${ normalizedHost }`;
		const refusal = await confirmAction( context.host, () => ( {
			/* translators: %s: preview site URL */
			heading: sprintf( __( 'Delete the preview site %s' ), url ),
			/* translators: %s: preview site URL */
			details: [ sprintf( __( 'Deletes the preview site %s from WordPress.com.' ), url ) ],
		} ) );
		if ( refusal ) {
			return refusal;
		}
		return runPreviewCommand( async () => {
			await context.host.previews.delete( normalizedHost, context.onProgress );
			return `Preview site "${ normalizedHost }" deleted.`;
		}, 'Failed to delete preview site' );
	},
	{ promptSnippet: 'Delete a preview site by hostname', annotations: REMOTE_OVERWRITE }
);
