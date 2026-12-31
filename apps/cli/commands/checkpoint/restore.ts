import { CheckpointCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { recordDatabaseRestore } from '@studio/common/lib/remote-sites';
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
import { describeContents, remoteCheckpoints } from './remote';
import type { RemoteCheckpoint } from '@studio/providers';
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

async function restoreRemote(
	siteFolder: string,
	id: string,
	remoteSite: string,
	review?: ( message: string ) => Promise< boolean >
) {
	const { provider, checkpoints, resolve } = remoteCheckpoints( remoteSite );
	checkpoints.validateId( id );
	const site = await getSiteByFolder( siteFolder );
	await withSiteOperation( site.path, 'restore', async () => {
		const { config, remote } = await resolve( site );
		const reviewCheckpoint = async ( checkpoint: RemoteCheckpoint ) => {
			const message = sprintf(
				/* translators: 1: site name, 2: site URL, 3: checkpoint contents */
				__(
					'Restore the checkpoint on %1$s (%2$s)? This will replace only what the checkpoint saved: %3$s. The current state of those parts is backed up first. This does not undo changes to uploads or other merged content, or remove plugins, themes, or tables added by a push.'
				),
				remote.name,
				remote.url,
				describeContents( checkpoint )
			);
			if ( review && ! ( await review( message ) ) ) {
				return false;
			}
			// Before the restore, which may finish on the server after the connection drops.
			if ( checkpoint.contents.includes( 'database' ) ) {
				await recordDatabaseRestore( provider, site.id, remote.id );
			}
			return true;
		};
		const undoId = await checkpoints.restore( config, remote, id, reviewCheckpoint );
		if ( undoId ) {
			const message = sprintf(
				/* translators: 1: restored checkpoint ID, 2: checkpoint ID that undoes the restore */
				__( 'Server checkpoint %1$s restored. To undo, restore %2$s.' ),
				id,
				undoId
			);
			console.log( message );
			logger.reportResult( { undoId } );
		}
	} );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'restore <id>',
		describe: __( 'Restore the site’s files and database to a checkpoint' ),
		builder: ( yargs ) =>
			yargs
				.positional( 'id', {
					type: 'string',
					demandOption: true,
					description: __( 'ID of the checkpoint, as `studio checkpoint list` shows it' ),
				} )
				.option( 'remote-site', {
					type: 'string',
					description: __( 'Restore a checkpoint on a connected remote site' ),
				} )
				.option( 'yes', {
					type: 'boolean',
					description: __( 'Restore a server checkpoint without prompting' ),
				} ),
		handler: async ( argv ) => {
			try {
				if ( argv.remoteSite !== undefined ) {
					if ( ! argv.yes && ! process.stdin.isTTY ) {
						throw new LoggerError(
							__( 'Restoring a server checkpoint without a terminal requires --yes.' )
						);
					}
					await restoreRemote(
						argv.path,
						argv.id,
						argv.remoteSite,
						argv.yes ? undefined : ( message ) => confirm( { message, default: false } )
					);
					return;
				}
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
