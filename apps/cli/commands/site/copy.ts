import fs from 'fs';
import os from 'os';
import path from 'path';
import { readConfig } from '@studio/common/lib/config/store';
import { recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import { generateNumberedName } from '@studio/common/lib/generate-site-name';
import { decodePassword } from '@studio/common/lib/passwords';
import { sanitizeFolderName } from '@studio/common/lib/sanitize-folder-name';
import { getSiteFileAccess } from '@studio/common/lib/site-file-access';
import { readDefaultSiteDirectory } from '@studio/common/lib/user-settings/user-preferences';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { runCommand as runCreateCommand } from 'cli/commands/site/create';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { updateSiteUrl } from 'cli/lib/import-export/import/update-site-url';
import {
	createMysqlDatabase,
	dropMysqlTables,
	exportMysqlTables,
	importMysqlFile,
	isMysqlSite,
	listMysqlTables,
	readSiteMysqlDatabase,
	type MysqlDatabase,
} from 'cli/lib/mysql';
import { ensureWpConfig } from 'cli/lib/native-php/site-setup';
import { getSiteDetails } from 'cli/lib/site-details';
import { withSiteOperation } from 'cli/lib/site-operations';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';

const defaultLogger = new Logger< LoggerAction >();

/**
 * Copies a MySQL site's tables into a database of their own: the copied wp-config.php names the
 * source's, where changing the copy would change the source.
 */
async function copyMysqlDatabase( sourcePath: string, copyName: string ): Promise< MysqlDatabase > {
	const source = await readSiteMysqlDatabase( sourcePath );
	const base = sanitizeFolderName( copyName )
		.replace( /[^a-z0-9]+/g, '_' )
		.replace( /^_+|_+$/g, '' );
	const copy = { ...source, name: '' };
	for ( let suffix = 1; ! copy.name || ! ( await createMysqlDatabase( copy ) ); suffix++ ) {
		copy.name = `${ ( base || 'wordpress' ).slice( 0, 56 ) }${ suffix > 1 ? `_${ suffix }` : '' }`;
	}
	const folder = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-copy-' ) );
	try {
		const dump = path.join( folder, 'database.sql' );
		await exportMysqlTables( source, dump, await listMysqlTables( source ) );
		await importMysqlFile( copy, dump );
	} catch ( error ) {
		await dropMysqlTables( copy ).catch( console.error );
		throw error;
	} finally {
		await fs.promises.rm( folder, { recursive: true, force: true } );
	}
	return copy;
}

async function pointAtMysqlDatabase(
	sitePath: string,
	phpVersion: SupportedPHPVersion,
	mysql: MysqlDatabase
): Promise< void > {
	await ensureWpConfig( sitePath, phpVersion, undefined, { mysql } );
	// A wp-config.php can take its settings from another file, which the copy would share.
	const { name } = await readSiteMysqlDatabase( sitePath );
	if ( name !== mysql.name ) {
		throw new LoggerError(
			sprintf(
				// translators: %s: database name
				__( 'The copy’s wp-config.php still uses the original site’s database "%s".' ),
				name
			)
		);
	}
}

export async function runCommand(
	sourceFolder: string,
	logger: Logger< LoggerAction > = defaultLogger
): Promise< ConfigSite > {
	return withSiteOperation( sourceFolder, 'duplicate', async () => {
		const source = await getSiteByFolder( sourceFolder );
		const siteDirectory = await readDefaultSiteDirectory( STUDIO_SITES_ROOT );
		const name = await generateNumberedName(
			`${ source.name } Copy`,
			( await readConfig() ).sites.map( ( site ) => site.name ),
			siteDirectory
		);
		const sitePath = path.join( siteDirectory, sanitizeFolderName( name ) );
		const phpVersion = source.phpVersion as SupportedPHPVersion;

		logger.reportStart( LoggerAction.COPY_SITE, __( 'Copying site files…' ) );
		const mysql = isMysqlSite( source ) ? await copyMysqlDatabase( source.path, name ) : undefined;
		try {
			await recursiveCopyDirectory( source.path, sitePath );
			if ( mysql ) {
				await pointAtMysqlDatabase( sitePath, phpVersion, mysql );
			}
			logger.reportSuccess( __( 'Site files copied' ) );
			await runCreateCommand(
				sitePath,
				{
					name,
					wpVersion: 'latest',
					phpVersion,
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
			if ( mysql ) {
				await dropMysqlTables( mysql ).catch( console.error );
			}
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
