import path from 'node:path';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { confirmAction } from './confirm-action';
import { defineTool, LOCAL_OVERWRITE } from './define-tool';
import { textResult } from './utils';

export const importSiteTool = defineTool(
	'site_import',
	'Imports a backup file into a local WordPress site. Supports .zip, .tar.gz, .sql, .wpress, and WordPress export (WXR) .xml formats. ' +
		'The site server will be stopped during import and restarted afterward if it was running.',
	{
		nameOrPath: Type.String( { description: 'The local site name or file system path' } ),
		importFile: Type.String( { description: 'Absolute path to the backup file to import' } ),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const extension = path.extname( args.importFile ).toLowerCase();
			const refusal = await confirmAction( context.host, () => ( {
				heading: sprintf(
					/* translators: 1: backup file name, 2: local site name */
					__( 'Import “%1$s” into “%2$s”' ),
					path.basename( args.importFile ),
					site.name
				),
				details: [
					/* translators: %s: backup file path */
					sprintf( __( 'Backup file: %s' ), args.importFile ),
					extension === '.xml'
						? __( 'Adds the export’s content to the site.' )
						: extension === '.sql'
						? __(
								'Replaces the tables in the site’s database that the backup holds, and keeps its other tables.'
						  )
						: __( 'Replaces the site’s database and files with the ones the backup holds.' ),
				],
			} ) );
			if ( refusal ) {
				return refusal;
			}
			await context.host.sites.import( site, args.importFile, context.onProgress );
			return textResult( `Imported ${ args.importFile } into "${ site.name }".` );
		} catch ( error ) {
			throw new Error(
				`Failed to import site: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet:
			'Import a backup file (.zip, .tar.gz, .sql, .wpress, .xml WordPress export) into a local site.',
		annotations: LOCAL_OVERWRITE,
	}
);
