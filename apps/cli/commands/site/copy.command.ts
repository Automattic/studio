import { __ } from '@wordpress/i18n';
import { StudioArgv } from 'cli/types';

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'copy',
		describe: __( 'Duplicate a site' ),
		handler: async ( argv ) => {
			const { commandHandler } = await import( 'cli/commands/site/copy' );
			return commandHandler( argv.path );
		},
	} );
};
