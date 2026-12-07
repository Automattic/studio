import { CheckpointCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { deleteCheckpoint } from 'cli/lib/checkpoints';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { confirm } from 'cli/lib/prompts';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< LoggerAction >();

/** Deletes one of the site's checkpoints, whatever its kind. */
export async function runCommand( siteFolder: string, checkpointId: string ): Promise< void > {
	const site = await getSiteByFolder( siteFolder );
	logger.reportStart( LoggerAction.DELETE, __( 'Deleting checkpoint…' ) );
	await deleteCheckpoint( site.id, checkpointId );
	/* translators: %s: a checkpoint's id */
	logger.reportSuccess( sprintf( __( 'Checkpoint %s deleted' ), checkpointId ) );
	logger.reportResult( { id: checkpointId } );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'delete <id>',
		describe: __( 'Delete a checkpoint' ),
		builder: ( yargs ) =>
			yargs.positional( 'id', {
				type: 'string',
				demandOption: true,
				description: __( 'ID of the checkpoint, as `studio checkpoint list` shows it' ),
			} ),
		handler: async ( argv ) => {
			try {
				if (
					process.stdin.isTTY &&
					! ( await confirm( { message: __( 'Delete this checkpoint?' ), default: false } ) )
				) {
					return;
				}
				await runCommand( argv.path, argv.id );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to delete the checkpoint' ), error )
				);
			}
		},
	} );
};
