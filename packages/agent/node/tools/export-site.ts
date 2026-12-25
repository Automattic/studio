import { __ } from '@wordpress/i18n';
import path from 'node:path';
import { Type } from 'typebox';
import { defineTool, LOCAL_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const exportSiteTool = defineTool(
	'site_export',
	'Exports a local WordPress site to a backup file: the full site (.zip or .tar.gz) or the database only (.sql). ' +
		'Or exports it as a Blueprint (.zip) that opens in WordPress Studio as a new copy of the site: everything a full export has, ' +
		'users and their email addresses included, so only share it with people who may see all of that. ' +
		'If no export file path is provided, creates a timestamped file in the current directory.',
	{
		nameOrPath: Type.String( { description: 'The local site name or file system path' } ),
		exportFile: Type.Optional(
			Type.String( {
				description:
					'Path for the export file. Use .zip or .tar.gz for full export, .sql for database only, .zip for a Blueprint. ' +
					'If omitted, a timestamped file is created in the current directory.',
			} )
		),
		mode: Type.Optional(
			Type.Enum( [ 'full', 'db', 'blueprint' ], {
				description:
					'Export mode: "full" for entire site, "db" for database only, "blueprint" for a Blueprint of the whole site. Defaults to "full".',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const mode = args.mode ?? 'full';

			let exportFile = args.exportFile;
			if ( ! exportFile ) {
				const timestamp = new Date().toISOString().replace( /[:.]/g, '-' ).slice( 0, 19 );
				const ext = mode === 'db' ? '.sql' : '.zip';
				const name = mode === 'blueprint' ? 'studio-blueprint' : 'studio-backup';
				exportFile = path.resolve( `${ name }-${ timestamp }${ ext }` );
			} else if ( mode === 'blueprint' && ! exportFile.endsWith( '.zip' ) ) {
				throw new Error( 'A Blueprint must be a .zip file.' );
			}

			await context.host.sites.export( site, exportFile, mode, context.onProgress );
			return textResult( `Exported "${ site.name }" to ${ exportFile }.` );
		} catch ( error ) {
			throw new ToolError(
				`Failed to export site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet:
			'Export a local site to a backup file (full site or database only), or as a Blueprint that opens in WordPress Studio as a copy of it.',
		title: () => __( 'Export a site' ),
		annotations: LOCAL_OVERWRITE,
	}
);
