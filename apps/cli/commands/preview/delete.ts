import { SNAPSHOT_EVENTS } from '@studio/common/lib/cli-events';
import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { forgetRemoteSite } from '@studio/common/lib/remote-sites';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { getPreviewBlogId } from '@studio/common/lib/snapshots';
import { PreviewCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __ } from '@wordpress/i18n';
import { deleteAllSnapshotsForUserFromConfig } from 'cli/lib/cli-config/snapshots';
import { emitCliEvent } from 'cli/lib/daemon-client';
import { deleteSnapshotSite } from 'cli/lib/preview-sites';
import {
	deleteSnapshotFromConfig,
	getSnapshotsFromConfig,
	isSnapshotExpired,
} from 'cli/lib/snapshots';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { classifyPreviewFailure } from 'cli/lib/utils';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

export enum Mode {
	DELETE_SINGLE_SNAPSHOT,
	DELETE_ALL_SNAPSHOT,
}

export async function runCommand(
	mode: Mode.DELETE_SINGLE_SNAPSHOT,
	host: string,
	logger?: Logger< LoggerAction >
): Promise< void >;
export async function runCommand(
	mode: Mode.DELETE_ALL_SNAPSHOT,
	host: undefined,
	logger?: Logger< LoggerAction >
): Promise< void >;
export async function runCommand(
	mode: Mode,
	host: string | undefined,
	logger: Logger< LoggerAction > = new Logger< LoggerAction >()
): Promise< void > {
	let step: LoggerAction | undefined;
	let previewProps: PreviewDeleteProps = {};
	try {
		const token = await requireAuthToken();

		const snapshots = await getSnapshotsFromConfig( token.id );

		if ( mode === Mode.DELETE_SINGLE_SNAPSHOT ) {
			step = LoggerAction.VALIDATE;
			logger.reportStart( step, __( 'Validating…' ) );

			const snapshotToDelete = snapshots.find( ( s ) => s.url === host );
			if ( ! snapshotToDelete ) {
				throw new LoggerError(
					__(
						'Preview site not found. ' +
							'Use the `studio preview list` command to see available preview sites.'
					),
					undefined,
					'not_found'
				);
			}
			// Resolved while the preview's record, which holds its id, still exists.
			previewProps = {
				blog_id: getPreviewBlogId( snapshotToDelete ),
				...( await getSiteTracksProps(
					{ siteId: snapshotToDelete.localSiteId },
					snapshotToDelete
				) ),
			};

			step = LoggerAction.DELETE;
			logger.reportStart( step, __( 'Deleting…' ) );
			if ( ! isSnapshotExpired( snapshotToDelete ) ) {
				await deleteSnapshotSite( snapshotToDelete, token.accessToken );
			}
			await deleteSnapshotFromConfig( snapshotToDelete.url );
			if ( snapshotToDelete.localSiteId )
				await forgetRemoteSite(
					'wpcom',
					snapshotToDelete.localSiteId,
					snapshotToDelete.atomicSiteId
				);
			await emitCliEvent( {
				event: SNAPSHOT_EVENTS.DELETED,
				data: { snapshotUrl: snapshotToDelete.url },
			} );
			await recordPreviewDeleteEvent( TRACKS_EVENTS.PREVIEW_SITE_DELETE, {
				...previewProps,
				success: true,
			} );
			logger.reportSuccess( __( 'Deletion successful' ) );
			logger.reportResult( { url: snapshotToDelete.url } );
		} else {
			logger.reportStart( LoggerAction.DELETE_ALL, __( 'Deleting all preview sites…' ) );

			const count = snapshots.length;
			for ( const snapshot of snapshots ) {
				if ( ! isSnapshotExpired( snapshot ) ) {
					await deleteSnapshotSite( snapshot, token.accessToken );
				}
			}
			for ( const snapshot of snapshots ) {
				if ( snapshot.localSiteId )
					await forgetRemoteSite( 'wpcom', snapshot.localSiteId, snapshot.atomicSiteId );
			}
			await deleteAllSnapshotsForUserFromConfig( token.id );
			await emitCliEvent( { event: SNAPSHOT_EVENTS.DELETED_ALL } );
			await recordPreviewDeleteEvent( TRACKS_EVENTS.PREVIEW_SITE_DELETE_ALL, { count } );

			logger.reportSuccess( __( 'Deletion successful' ) );
		}
	} catch ( error ) {
		if ( mode === Mode.DELETE_SINGLE_SNAPSHOT ) {
			await recordPreviewDeleteEvent( TRACKS_EVENTS.PREVIEW_SITE_DELETE, {
				...previewProps,
				success: false,
				failure_reason: classifyPreviewFailure( error, step ),
			} );
		}
		throw error instanceof LoggerError
			? error
			: new LoggerError( __( 'Failed to delete preview site' ), error );
	}
}

type PreviewDeleteProps = { blog_id?: number; site_id?: string; preview_id?: string };

async function recordPreviewDeleteEvent(
	event: typeof TRACKS_EVENTS.PREVIEW_SITE_DELETE | typeof TRACKS_EVENTS.PREVIEW_SITE_DELETE_ALL,
	props: ( PreviewDeleteProps & { success: boolean; failure_reason?: string } ) | { count: number }
): Promise< void > {
	try {
		await recordTracksEvent( event, props );
	} catch {
		// Best-effort telemetry — never block or fail preview deletion.
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'delete [host] [--all]',
		describe: __( 'Delete preview site(s)' ),
		builder: ( yargs ) => {
			return yargs
				.option( 'all', {
					type: 'boolean',
					describe: __( 'Delete all preview sites for your user' ),
					default: false,
				} )
				.positional( 'host', {
					type: 'string',
					description: __( 'Hostname of the preview site to delete' ),
				} )
				.check( ( argv ) => {
					if ( ! argv.all && ! argv.host ) {
						throw new Error( __( 'Hostname is required unless --all is passed.' ) );
					}
					return true;
				} )
				.option( 'path', {
					hidden: true,
				} );
		},
		handler: async ( argv ) => {
			const logger = new Logger< LoggerAction >();
			try {
				if ( argv.all ) {
					await runCommand( Mode.DELETE_ALL_SNAPSHOT, undefined, logger );
				} else if ( argv.host ) {
					const normalizedHost = normalizeHostname( argv.host );
					await runCommand( Mode.DELETE_SINGLE_SNAPSHOT, normalizedHost, logger );
				}
			} catch ( error ) {
				logger.reportError( error as LoggerError );
			}
		},
	} );
};
