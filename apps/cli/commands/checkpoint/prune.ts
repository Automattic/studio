import { CheckpointCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, _n, sprintf } from '@wordpress/i18n';
import { pruneCheckpoints } from 'cli/lib/checkpoints';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< LoggerAction >();

/** Deletes the automatic checkpoints past the retention setting and the storage cap now. */
export async function runCommand( siteFolder: string ): Promise< void > {
	const site = await getSiteByFolder( siteFolder );
	logger.reportStart( LoggerAction.PRUNE, __( 'Cleaning up checkpoints…' ) );
	const deleted = await pruneCheckpoints( site );
	logger.reportSuccess(
		sprintf(
			/* translators: %d: number of checkpoints deleted */
			_n( 'Deleted %d checkpoint', 'Deleted %d checkpoints', deleted.length ),
			deleted.length
		)
	);
	logger.reportResult( deleted );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'prune',
		describe: __(
			'Delete the automatic checkpoints older than the app’s setting or past the storage limit'
		),
		handler: async ( argv ) => {
			try {
				await runCommand( argv.path );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to clean up checkpoints' ), error )
				);
			}
		},
	} );
};
