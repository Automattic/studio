import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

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
			await context.host.sites.import( site, args.importFile, context.onProgress );
			return textResult( `Imported ${ args.importFile } into "${ site.name }".` );
		} catch ( error ) {
			throw new ToolError(
				`Failed to import site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet:
			'Import a backup file (.zip, .tar.gz, .sql, .wpress, .xml WordPress export) into a local site.',
		title: () => __( 'Import a site' ),
		annotations: LOCAL_OVERWRITE,
		confirmation: async ( args, host, createdSites ) => {
			const site = await host.sites.resolve( args.nameOrPath );
			return createdSites?.has( site.path )
				? undefined
				: {
						// translators: %s is the name of a site.
						question: sprintf( __( 'Import a backup into "%s"?' ), site.name ),
						details: [ args.importFile, __( 'This replaces what is in the site.' ) ],
				  };
		},
	}
);
