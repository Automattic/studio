import { __, _n, sprintf } from '@wordpress/i18n';
import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { deleteEach } from './delete-each';

export const deletePreviewTool = defineTool(
	'preview_delete',
	'Deletes WordPress.com preview sites by hostname or URL. Requires WordPress.com authentication.',
	{
		hosts: Type.Array( Type.String(), {
			minItems: 1,
			description:
				'The hostname or URL of every preview to delete, for example "site.wordpress.com"',
		} ),
	},
	async ( args, context ) =>
		deleteEach( args.hosts.map( normalizeHostname ), 'preview site', async ( host ) => {
			await context.host.previews.delete( host, context.onProgress, context.tracks );
			return `Preview site "${ host }" deleted.`;
		} ),
	{
		promptSnippet: 'Delete one or more preview sites by hostname',
		title: () => __( 'Delete preview sites' ),
		annotations: REMOTE_OVERWRITE,
		confirmation: async ( { hosts } ) => ( {
			question: sprintf(
				// translators: %d is a number of preview sites.
				_n( 'Delete %d preview site?', 'Delete %d preview sites?', hosts.length ),
				hosts.length
			),
			details: hosts.map( normalizeHostname ),
		} ),
	}
);
