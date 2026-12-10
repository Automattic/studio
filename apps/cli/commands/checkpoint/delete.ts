import { CheckpointCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { deleteAllCheckpoints, deleteCheckpoint } from 'cli/lib/checkpoints';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { confirm } from 'cli/lib/prompts';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< LoggerAction >();

/** Deletes one of the site's checkpoints, whatever its kind, or all of them when given no id. */
export async function runCommand( siteFolder: string, checkpointId?: string ): Promise< void > {
	const site = await getSiteByFolder( siteFolder );
	if ( checkpointId === undefined ) {
		logger.reportStart( LoggerAction.DELETE, __( 'Deleting checkpoints…' ) );
		await deleteAllCheckpoints( site.id );
		logger.reportSuccess( __( 'Checkpoints deleted' ) );
		logger.reportResult( {} );
		return;
	}
	logger.reportStart( LoggerAction.DELETE, __( 'Deleting checkpoint…' ) );
	await deleteCheckpoint( site.id, checkpointId );
	/* translators: %s: a checkpoint's id */
	logger.reportSuccess( sprintf( __( 'Checkpoint %s deleted' ), checkpointId ) );
	logger.reportResult( { id: checkpointId } );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'delete [id]',
		describe: __( 'Delete a checkpoint, or all of them' ),
		builder: ( yargs ) =>
			yargs
				.positional( 'id', {
					type: 'string',
					description: __( 'ID of the checkpoint, as `studio checkpoint list` shows it' ),
				} )
				.option( 'all', {
					type: 'boolean',
					description: __( 'Delete all of the site’s checkpoints, the ones you saved too' ),
					conflicts: 'id',
				} )
				.check( ( argv ) => {
					if ( argv.id === undefined && ! argv.all ) {
						throw new Error( __( 'Give the ID of a checkpoint, or --all' ) );
					}
					return true;
				} ),
		handler: async ( argv ) => {
			try {
				const message = argv.all
					? __( 'Delete all of the site’s checkpoints?' )
					: __( 'Delete this checkpoint?' );
				if ( process.stdin.isTTY && ! ( await confirm( { message, default: false } ) ) ) {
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
