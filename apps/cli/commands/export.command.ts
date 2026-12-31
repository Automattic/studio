import path from 'path';
import { __ } from '@wordpress/i18n';
import { untildify } from 'cli/lib/utils';
import { StudioArgv } from 'cli/types';

export const builder = ( yargs: StudioArgv ) => {
	return yargs
		.positional( 'export-file', {
			type: 'string',
			normalize: true,
			demandOption: false,
			description: __(
				'Path to the export file. All exports can use .zip or .tar.gz. Database-only exports can also use .sql.'
			),
			coerce: ( value ) => {
				return path.resolve( untildify( value ) );
			},
		} )
		.option( 'mode', {
			type: 'string',
			choices: [ 'full', 'content', 'db', 'blueprint' ] as const,
			default: 'full' as const,
			description: __(
				'Export the full site, just the content, just the database, or a Blueprint of the full site, users included, that opens in WordPress Studio as a copy of it. Default exports full site.'
			),
		} );
};

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'export [export-file]',
		describe: __( 'Export site to a backup file' ),
		builder,
		handler: async ( argv ) => {
			const { commandHandler } = await import( 'cli/commands/export' );
			return commandHandler( argv );
		},
	} );
};
