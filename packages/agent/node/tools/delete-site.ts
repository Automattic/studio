import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { confirmAction } from './confirm-action';
import { defineTool, LOCAL_OVERWRITE } from './define-tool';
import { textResult } from './utils';

export const deleteSiteTool = defineTool(
	'site_delete',
	'Deletes a WordPress site by name or path. Removes the site from Studio and keeps its files on disk, unless deleteFiles moves them to trash.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
		deleteFiles: Type.Optional(
			Type.Boolean( {
				description:
					'Move site files to trash. Set it to true only when the user asked to remove the site files; otherwise they stay on disk.',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const deleteFiles = args.deleteFiles === true;
			const refusal = await confirmAction(
				context.host,
				() => ( {
					heading: deleteFiles
						? /* translators: %s: site name */
						  sprintf( __( 'Delete the site “%s” and its files' ), site.name )
						: /* translators: %s: site name */
						  sprintf( __( 'Delete the site “%s”' ), site.name ),
					details: [
						__( 'Deletes its chats and any preview sites it has.' ),
						sprintf(
							deleteFiles
								? /* translators: %s: folder path */
								  __( 'Moves its folder to the Trash: %s' )
								: /* translators: %s: folder path */
								  __( 'Keeps its folder on disk: %s' ),
							site.path
						),
					],
				} ),
				{ askInAuto: true }
			);
			if ( refusal ) {
				return refusal;
			}
			const { warnings } = await context.host.sites.delete( site, deleteFiles, context.onProgress );
			return textResult( [ `Site "${ site.name }" deleted.`, ...warnings ].join( '\n' ) );
		} catch ( error ) {
			throw new Error(
				`Failed to delete site: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet: 'Delete a site from Studio and optionally move its files to trash',
		annotations: LOCAL_OVERWRITE,
	}
);
