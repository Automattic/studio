import path from 'path';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, _n, sprintf } from '@wordpress/i18n';
import { runCommand as startSite } from 'cli/commands/site/start';
import { Mode as StopMode, runCommand as stopSite } from 'cli/commands/site/stop';
import { getSiteByFolder, getSiteUrl } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { isSiteRunning } from 'cli/lib/site-utils';
import { assertRunsOnSqlite } from 'cli/lib/mysql';
import { exportStaticSite } from 'cli/lib/static-export';
import { onCancel } from 'cli/lib/sync-activity';
import { Logger, LoggerError } from 'cli/logger';
import type { builder } from 'cli/commands/export-static.command';
import type { CommandArgs } from 'cli/types';

const logger = new Logger< LoggerAction >();

export type StaticExportStep = 'startingSite' | 'generatingStaticSite' | 'stoppingSite';

export async function runCommand(
	sitePath: string,
	outputDir: string,
	destinationUrl: string | undefined,
	overwrite: boolean,
	beforeExport?: () => Promise< void >,
	onStep?: ( step: StaticExportStep ) => void
): Promise< void > {
	const site = await getSiteByFolder( sitePath );
	assertRunsOnSqlite( site, __( 'Static exports aren’t supported for MySQL sites yet.' ) );

	await connectToDaemon();
	const wasRunning = await isSiteRunning( site.id );
	await disconnectFromDaemon();

	// Pages are rendered by the running site, so start it for the export if needed.
	const stop = async () => {
		if ( ! wasRunning ) {
			await stopSite( StopMode.STOP_SINGLE_SITE, sitePath, logger );
		}
	};
	if ( ! wasRunning ) {
		onStep?.( 'startingSite' );
		await startSite( sitePath, true, true, logger );
	}
	const forgetStop = onCancel( stop );

	try {
		await beforeExport?.();
		onStep?.( 'generatingStaticSite' );
		logger.reportStart( LoggerAction.EXPORT_SITE, __( 'Generating static site…' ) );
		const { skippedUrls } = await exportStaticSite( {
			site,
			sourceUrl: getSiteUrl( site ),
			outputDir,
			destinationUrl,
			overwrite,
			onProgress: ( message ) => logger.reportProgress( message ),
		} );
		if ( skippedUrls.length ) {
			logger.reportWarning(
				sprintf(
					// translators: 1: number of pages or files, 2: list of their URLs.
					_n(
						'%1$d page or file could not be exported: %2$s',
						'%1$d pages or files could not be exported: %2$s',
						skippedUrls.length
					),
					skippedUrls.length,
					formatSkippedUrls( skippedUrls )
				)
			);
		}
		logger.reportSuccess( sprintf( __( 'Static site exported to %s' ), outputDir ) );
	} finally {
		forgetStop();
		if ( ! wasRunning ) {
			onStep?.( 'stoppingSite' );
		}
		await stop();
	}
}

const MAX_LISTED_SKIPPED_URLS = 5;

function formatSkippedUrls( urls: string[] ): string {
	const listed = urls
		.slice( 0, MAX_LISTED_SKIPPED_URLS )
		.map( ( url ) => ( URL.canParse( url ) ? new URL( url ).pathname : url ) )
		.join( ', ' );
	const more = urls.length - MAX_LISTED_SKIPPED_URLS;
	// translators: 1: list of URLs, 2: number of URLs left out of the list.
	return more > 0 ? sprintf( __( '%1$s and %2$d more' ), listed, more ) : listed;
}

export async function commandHandler( argv: CommandArgs< typeof builder > ) {
	try {
		const outputDir =
			argv.outputDir ?? path.join( process.cwd(), `${ path.basename( argv.path ) }-static` );
		await runCommand( argv.path, outputDir, argv.baseUrl, argv.overwrite );
	} catch ( error ) {
		logger.reportError(
			error instanceof LoggerError
				? error
				: new LoggerError( __( 'Failed to export static site' ), error )
		);
	}
}
