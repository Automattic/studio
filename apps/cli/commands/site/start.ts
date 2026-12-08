import { findPortConflict, getPortConflictMessage } from '@studio/common/lib/port-holder';
import { updateManagedInstructionFiles } from '@studio/common/lib/agent-skills';
import { checkMaintenanceFile } from '@studio/common/lib/maintenance-file';
import { getFrontendUrl, isHeadlessSite } from '@studio/common/lib/site-frontend';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { getSiteByFolder, updateSiteLatestCliPid } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { getAiInstructionsPath } from 'cli/lib/dependency-management/paths';
import { isFrontendRunning, startFrontendServer } from 'cli/lib/frontend/server';
import { getSiteDetails } from 'cli/lib/site-details';
import { SiteStartCancelled, withSiteStart } from 'cli/lib/site-operations';
import { logSiteDetails, openSiteInBrowser, setupCustomDomain } from 'cli/lib/site-utils';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { isServerRunning, startWordPressServer } from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { builder } from 'cli/commands/site/start.command';
import type { CommandArgs } from 'cli/types';

const defaultLogger = new Logger< LoggerAction >();

// WordPress runs first: the frontend is pointed at the site URL and fetches from
// it. A frontend that fails to start (no Node.js, a broken project) is reported
// without failing the start: WordPress is up, and the frontend's logs say why.
// A stop that arrives while the frontend starts ends the start, as it does for WordPress.
async function startFrontendIfHeadless(
	site: ConfigSite,
	logger: Logger< LoggerAction >,
	signal: AbortSignal
): Promise< void > {
	if ( ! isHeadlessSite( site ) ) {
		return;
	}
	if ( await isFrontendRunning( site.id ) ) {
		logger.reportSuccess( __( 'Frontend is already running' ) );
		return;
	}
	logger.reportStart( LoggerAction.START_FRONTEND, __( 'Starting frontend…' ) );
	try {
		await startFrontendServer( site, logger, signal );
		signal.throwIfAborted();
	} catch ( error ) {
		signal.throwIfAborted();
		logger.reportError(
			error instanceof LoggerError
				? error
				: new LoggerError( __( 'Failed to start the frontend' ), error ),
			false
		);
		return;
	}
	logger.reportSuccess(
		sprintf(
			// translators: %s: the frontend URL, e.g. http://localhost:4321
			__( 'Frontend started at %s' ),
			getFrontendUrl( site.frontend )
		)
	);
}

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

		const runningProcess = await isServerRunning( site.id );
		signal.throwIfAborted();
		if ( runningProcess ) {
			logger.reportSuccess( __( 'WordPress server is already running' ) );
			if ( runningProcess.status === 'online' ) {
				await updateSiteLatestCliPid( site.id, runningProcess.pid );
			}
			await startFrontendIfHeadless( site, logger, signal );
			if ( ! skipBrowser ) {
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
		} catch ( error ) {
			signal.throwIfAborted();
			const conflict = await findPortConflict( String( error ) );
			throw new LoggerError(
				conflict ? getPortConflictMessage( conflict ) : __( 'Failed to start WordPress server' ),
				error
			);
		}

		await startFrontendIfHeadless( site, logger, signal );

		if ( ! skipLogDetails ) {
			logSiteDetails( site );
		}

		if ( ! skipBrowser ) {
			await openSiteInBrowser( site );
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
