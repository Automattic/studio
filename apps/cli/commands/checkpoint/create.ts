import { readAuthToken } from '@studio/common/lib/auth-token';
import { CheckpointCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { saveCheckpoint } from 'cli/lib/checkpoints';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { Checkpoint } from '@studio/common/sites/checkpoints';

const logger = new Logger< LoggerAction >();

/** Saves a manual checkpoint of the site, which no cleanup ever deletes. */
export async function runCommand( siteFolder: string, name?: string ): Promise< Checkpoint > {
	const site = await getSiteByFolder( siteFolder );
	logger.reportStart( LoggerAction.SAVE, __( 'Saving checkpoint…' ) );
	const trimmedName = name?.trim();
	const account = await readAuthToken().catch( () => null );
	const savedBy = account?.displayName.trim();
	const checkpoint = await saveCheckpoint( site, {
		kind: 'manual',
		...( trimmedName ? { name: trimmedName } : {} ),
		...( savedBy ? { savedBy } : {} ),
	} );
	/* translators: %s: a checkpoint's id */
	logger.reportSuccess( sprintf( __( 'Checkpoint %s saved' ), checkpoint.id ) );
	logger.reportResult( checkpoint );
	return checkpoint;
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'create',
		describe: __( 'Save a checkpoint of the site’s files and database' ),
		builder: ( yargs ) =>
			yargs.option( 'name', {
				type: 'string',
				description: __( 'Name of the checkpoint' ),
			} ),
		handler: async ( argv ) => {
			try {
				await runCommand( argv.path, argv.name );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to save the checkpoint' ), error )
				);
			}
		},
	} );
};
