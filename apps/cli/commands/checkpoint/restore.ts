import { CheckpointCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import {
	assertCheckpointsSupported,
	checkpointNotFoundError,
	listCheckpoints,
	restoreCheckpoint,
} from 'cli/lib/checkpoints';
import { clearSiteLatestCliPid, getSiteByFolder } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { confirm } from 'cli/lib/prompts';
import { markSiteRestarting, withSiteOperation } from 'cli/lib/site-operations';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import {
	isServerRunning,
	startWordPressServer,
	stopWordPressServer,
} from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { Checkpoint } from '@studio/common/sites/checkpoints';

const logger = new Logger< LoggerAction >();

/**
 * Returns the site's files and database to the checkpoint, holding the site so no other operation
 * runs meanwhile. The site's current state is saved first as a "Before restore" checkpoint, or held
 * by its latest checkpoint when unchanged since it; this returns that checkpoint, which undoes the
 * restore. When it can't be saved, the site is left as it was. A site that was running is stopped
 * for the rewrite and started again after it.
 */
export async function runCommand(
	siteFolder: string,
	checkpointId: string
): Promise< Checkpoint > {
	const site = await getSiteByFolder( siteFolder );
	return withSiteOperation( site.path, 'restore', async () => {
		assertCheckpointsSupported( site );
		// Before stopping the site, so a mistyped id leaves it running.
		if ( ! ( await listCheckpoints( site.id ) ).some( ( { id } ) => id === checkpointId ) ) {
			throw checkpointNotFoundError();
		}
		await connectToDaemon();
		try {
			const wasRunning = !! ( await isServerRunning( site.id ) );
			if ( wasRunning ) {
				logger.reportStart( LoggerAction.STOP_SITE, __( 'Stopping WordPress server…' ) );
				await markSiteRestarting( site.id );
				await stopWordPressServer( site.id );
				await clearSiteLatestCliPid( site.id );
				logger.reportSuccess( __( 'WordPress server stopped' ) );
			}
			try {
				logger.reportStart( LoggerAction.RESTORE, __( 'Restoring checkpoint…' ) );
				const undo = await restoreCheckpoint( site, checkpointId );
				/* translators: %s: a checkpoint's id */
				logger.reportSuccess( sprintf( __( 'Checkpoint %s restored' ), checkpointId ) );
				logger.reportResult( undo );
				return undo;
			} finally {
				if ( wasRunning ) {
					await keepSqliteIntegrationUpdated( site.path );
					logger.reportStart( LoggerAction.START_SITE, __( 'Starting WordPress server…' ) );
					await startWordPressServer( site, logger, 'restore' );
					logger.reportSuccess( __( 'WordPress server started' ) );
				}
			}
		} finally {
			await disconnectFromDaemon();
		}
	} );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'restore <id>',
		describe: __( 'Restore the site’s files and database to a checkpoint' ),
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
					! ( await confirm( {
						message: __(
							'Everything changed in the site since this checkpoint will be undone. Its current state is saved as a checkpoint first. Restore it?'
						),
						default: false,
					} ) )
				) {
					return;
				}
				await runCommand( argv.path, argv.id );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to restore the checkpoint' ), error )
				);
			}
		},
	} );
};
