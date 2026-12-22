import { findPortConflict, getPortConflictMessage } from '@studio/common/lib/port-holder';
import { updateManagedInstructionFiles } from '@studio/common/lib/agent-skills';
import { checkMaintenanceFile } from '@studio/common/lib/maintenance-file';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { getSiteByFolder, updateSiteLatestCliPid } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { getAiInstructionsPath } from 'cli/lib/dependency-management/paths';
import { getExternalDatabaseError } from 'cli/lib/external-database';
import { recoverSitePortChange } from 'cli/lib/site-port-recovery';
import { getSiteDetails } from 'cli/lib/site-details';
import { SiteStartCancelled, withSiteStart } from 'cli/lib/site-operations';
import {
	logSiteDetails,
	openSiteInBrowser,
	setupCustomDomain,
	shouldOpenSiteInBrowser,
} from 'cli/lib/site-utils';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { getRecoveryErrorMessage, isRecoverableStartError } from 'cli/lib/php-error-recovery';
import { reconcileSiteRecovery, startCliRecovery } from 'cli/lib/site-recovery';
import { isServerRunning, startWordPressServer } from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { builder } from 'cli/commands/site/start.command';
import type { CommandArgs } from 'cli/types';

const defaultLogger = new Logger< LoggerAction >();

export async function runCommand(
	sitePath: string,
	skipBrowser = false,
	skipLogDetails = false,
	logger: Logger< LoggerAction > = defaultLogger,
	// Aborts when the caller of an in-process start cancels it.
	cancelled?: AbortSignal
): Promise< void > {
	return withSiteStart( sitePath, ( signal ) =>
		startSite(
			sitePath,
			skipBrowser,
			skipLogDetails,
			logger,
			cancelled ? AbortSignal.any( [ signal, cancelled ] ) : signal
		)
	);
}

async function startSite(
	sitePath: string,
	skipBrowser: boolean,
	skipLogDetails: boolean,
	logger: Logger< LoggerAction >,
	signal: AbortSignal
): Promise< void > {
	try {
		logger.reportStart( LoggerAction.START_DAEMON, __( 'Starting process daemon…' ) );
		await connectToDaemon();
		logger.reportSuccess( __( 'Process daemon started' ) );

		logger.reportStart( LoggerAction.LOAD_SITES, __( 'Loading site…' ) );
		const site = await getSiteByFolder( sitePath );
		logger.reportSuccess( __( 'Site loaded' ) );

		// A site mid-pull (`pulling`) or whose last pull failed
		// (`pull-failed`) is not a healthy install — its directory may be
		// partially written. Refuse to start it rather than serve a broken
		// site; recovery is to re-run the (idempotent) pull or delete it.
		if ( site.status !== 'ready' ) {
			const detail =
				site.status === 'pulling'
					? __( 'A pull is in progress or was interrupted before it finished.' )
					: __( 'Its last pull failed and the site is incomplete.' );
			throw new LoggerError(
				sprintf(
					// translators: %s: explanation of why the site is not ready to start.
					__(
						'This site is not ready to start. %s Re-run `studio pull` to finish the pull, or `studio delete` to remove the site.'
					),
					detail
				)
			);
		}

		await recoverSitePortChange( site );
		await reconcileSiteRecovery( site );
		const runningProcess = await isServerRunning( site.id );
		signal.throwIfAborted();
		if ( runningProcess ) {
			logger.reportSuccess( __( 'WordPress server is already running' ) );
			if ( runningProcess.status === 'online' ) {
				await updateSiteLatestCliPid( site.id, runningProcess.pid );
			}
			if ( shouldOpenSiteInBrowser( skipBrowser ) ) {
				await openSiteInBrowser( site );
			}
			if ( ! skipLogDetails ) {
				logSiteDetails( site );
			}
			return;
		}

		await setupCustomDomain( site, logger );

		logger.reportStart(
			LoggerAction.INSTALL_SQLITE,
			__( 'Setting up SQLite integration, if needed…' )
		);
		signal.throwIfAborted();
		await keepSqliteIntegrationUpdated( sitePath );
		logger.reportSuccess( __( 'SQLite integration configured as needed' ) );

		try {
			await updateManagedInstructionFiles( site, getAiInstructionsPath() );
		} catch ( error ) {
			logger.reportError(
				new LoggerError( __( 'Failed to update AI instructions. Proceeding anyway…' ), error ),
				false
			);
		}

		const maintenanceCheck = checkMaintenanceFile( sitePath );
		if ( maintenanceCheck.exists && ! maintenanceCheck.isStale ) {
			throw new LoggerError(
				__(
					'This site is in maintenance mode. WordPress is currently performing an update. The maintenance lock should expire automatically within 10 minutes. Please wait and try again.'
				)
			);
		}

		logger.reportStart( LoggerAction.START_SITE, __( 'Starting WordPress server…' ) );
		try {
			await startWordPressServer( site, logger, 'start', undefined, signal );
			signal.throwIfAborted();

			logger.reportSuccess( __( 'WordPress server started' ) );

			if ( ! skipLogDetails ) {
				logSiteDetails( site );
			}

			if ( shouldOpenSiteInBrowser( skipBrowser ) ) {
				await openSiteInBrowser( site );
			}
		} catch ( error ) {
			signal.throwIfAborted();
			const externalDatabaseError = getExternalDatabaseError( sitePath, error );
			if ( externalDatabaseError ) {
				throw externalDatabaseError;
			}
			const conflict = await findPortConflict( String( error ) );
			if ( conflict ) {
				throw new LoggerError( getPortConflictMessage( conflict ), error );
			}

			if ( isRecoverableStartError( error ) ) {
				const recoveryError = getRecoveryErrorMessage( error );
				try {
					await startCliRecovery( site, recoveryError );
				} catch ( recoveryStartError ) {
					throw new LoggerError( __( 'Failed to start WordPress server' ), recoveryStartError );
				}
				throw new LoggerError(
					sprintf(
						// translators: 1: WordPress bootstrap or PHP error. 2: site port number.
						__( 'WordPress failed to start: %1$s The site is in recovery on port %2$d.' ),
						recoveryError,
						site.port
					),
					error
				);
			}

			throw new LoggerError( __( 'Failed to start WordPress server' ), error );
		}
	} finally {
		await disconnectFromDaemon();
	}
}
export async function commandHandler( argv: CommandArgs< typeof builder > ) {
	try {
		await runCommand( argv.path, argv.skipBrowser, argv.skipLogDetails );
		// Read after the operation is released, so Studio can show the site as it now is.
		defaultLogger.reportResult( {
			...getSiteDetails( await getSiteByFolder( argv.path ) ),
			running: true,
		} );
	} catch ( error ) {
		if ( error instanceof SiteStartCancelled ) {
			defaultLogger.reportSuccess( error.message );
			defaultLogger.reportResult( {
				...getSiteDetails( await getSiteByFolder( argv.path ) ),
				running: false,
			} );
		} else if ( error instanceof LoggerError ) {
			defaultLogger.reportError( error );
		} else {
			const loggerError = new LoggerError( __( 'Failed to start site' ), error );
			defaultLogger.reportError( loggerError );
		}
	}
}
