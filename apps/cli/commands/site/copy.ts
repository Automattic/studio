import fs from 'fs';
import path from 'path';
import { readConfig } from '@studio/common/lib/config/store';
import { recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import { generateNumberedName } from '@studio/common/lib/generate-site-name';
import { decodePassword } from '@studio/common/lib/passwords';
import { sanitizeFolderName } from '@studio/common/lib/sanitize-folder-name';
import { getSiteFileAccess } from '@studio/common/lib/site-file-access';
import { readDefaultSiteDirectory } from '@studio/common/lib/user-settings/user-preferences';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __ } from '@wordpress/i18n';
import { runCommand as runCreateCommand } from 'cli/commands/site/create';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { updateSiteUrl } from 'cli/lib/import-export/import/update-site-url';
import { assertRunsOnSqlite } from 'cli/lib/mysql';
import { getSiteDetails } from 'cli/lib/site-details';
import { withSiteOperation } from 'cli/lib/site-operations';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';

const defaultLogger = new Logger< LoggerAction >();

export async function runCommand(
	sourceFolder: string,
	logger: Logger< LoggerAction > = defaultLogger
): Promise< ConfigSite > {
	return withSiteOperation( sourceFolder, 'duplicate', async () => {
		const source = await getSiteByFolder( sourceFolder );
		assertRunsOnSqlite( source.path );
		const siteDirectory = await readDefaultSiteDirectory( STUDIO_SITES_ROOT );
		const name = await generateNumberedName(
			`${ source.name } Copy`,
			( await readConfig() ).sites.map( ( site ) => site.name ),
			siteDirectory
		);
		const sitePath = path.join( siteDirectory, sanitizeFolderName( name ) );

		logger.reportStart( LoggerAction.COPY_SITE, __( 'Copying site files…' ) );
		await recursiveCopyDirectory( source.path, sitePath );
		logger.reportSuccess( __( 'Site files copied' ) );
		try {
			await runCreateCommand(
				sitePath,
				{
					name,
					wpVersion: 'latest',
					phpVersion: source.phpVersion as SupportedPHPVersion,
					fileAccess: getSiteFileAccess( source ),
					enableHttps: false,
					adminUsername: source.adminUsername,
					adminPassword: source.adminPassword ? decodePassword( source.adminPassword ) : undefined,
					adminEmail: source.adminEmail,
					noStart: true,
					skipBrowser: true,
					skipLogDetails: true,
					flowType: 'duplicate',
				},
				logger
			);
		} catch ( error ) {
			await fs.promises.rm( sitePath, { recursive: true, force: true } );
			throw error;
		}

		// The copied database still points at the source site's URL.
		const copy = await getSiteByFolder( sitePath );
		await updateSiteUrl( copy );
		return copy;
	} );
}

export async function commandHandler( sourceFolder: string ) {
	try {
		defaultLogger.reportResult( {
			...getSiteDetails( await runCommand( sourceFolder ) ),
			running: false,
		} );
	} catch ( error ) {
		defaultLogger.reportError(
			error instanceof LoggerError ? error : new LoggerError( __( 'Failed to copy site' ), error )
		);
	}
}
