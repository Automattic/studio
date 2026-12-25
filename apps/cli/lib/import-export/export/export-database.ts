import path from 'path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { generateBackupFilename } from '@studio/common/lib/generate-backup-filename';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { __, sprintf } from '@wordpress/i18n';
import { move } from 'fs-extra';
import {
	exportMysqlTables,
	isMysqlSite,
	listMysqlTables,
	readSiteMysqlDatabase,
} from 'cli/lib/mysql';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { replaceMysql8OnlyCollations } from 'cli/lib/sqlite-collations';
import { summarizeWpCliStderr } from 'cli/lib/wp-cli-stderr';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

async function createDatabaseExportError(
	message: string,
	stderrText: Promise< string >
): Promise< LoggerError > {
	const stderr = ( await stderrText ).trim();
	if ( ! stderr ) {
		return new LoggerError( message, undefined, 'database_export' );
	}
	console.error( message, stderr );
	return new LoggerError( message, new Error( summarizeWpCliStderr( stderr ) ), 'database_export' );
}

export async function exportDatabaseToFile(
	site: ConfigSite,
	finalDestination: string
): Promise< void > {
	if ( isMysqlSite( site.path ) ) {
		const mysql = await readSiteMysqlDatabase( site.path );
		await exportMysqlTables( mysql, finalDestination, await listMysqlTables( mysql ) );
		return;
	}

	const tempFileName = `${ generateBackupFilename( 'db-export' ) }.sql`;

	// Exports don't start the site, so the start-time collation fix may not have run yet.
	await replaceMysql8OnlyCollations( site.path );

	// Execute the command to export directly to a temp file in the site directory (cwd).
	await using command = await runWpCliCommand(
		site,
		[ 'sqlite', 'export', tempFileName, '--enable-ast-driver', '--skip-plugins', '--skip-themes' ],
		{
			requireSqliteCliCommand: true,
			phpVersion: DEFAULT_PHP_VERSION,
		}
	);

	const exitCode = await command.response.exitCode;
	if ( exitCode !== 0 ) {
		throw await createDatabaseExportError(
			__( 'Database export failed' ),
			command.response.stderrText
		);
	}

	const tempFilePath = path.join( site.path, tempFileName );
	await move( tempFilePath, finalDestination );
}

async function listSqliteTables( site: ConfigSite ): Promise< string[] > {
	await replaceMysql8OnlyCollations( site.path );

	await using command = await runWpCliCommand(
		site,
		[
			'sqlite',
			'tables',
			'--format=json',
			'--enable-ast-driver',
			'--skip-plugins',
			'--skip-themes',
		],
		{
			requireSqliteCliCommand: true,
			phpVersion: DEFAULT_PHP_VERSION,
		}
	);

	const tablesStdout = await command.response.stdoutText;
	const exitCode = await command.response.exitCode;
	if ( exitCode !== 0 ) {
		throw await createDatabaseExportError(
			__( 'Database export failed' ),
			command.response.stderrText
		);
	}

	try {
		return parseJsonFromPhpOutput( tablesStdout ) as string[];
	} catch ( error ) {
		console.error(
			sprintf( __( 'Could not get list of database tables. The WP CLI output: %s' ), tablesStdout )
		);
		throw new LoggerError(
			__( 'Could not get list of database tables to export.' ),
			undefined,
			'database_export'
		);
	}
}

export async function exportDatabaseToMultipleFiles(
	site: ConfigSite,
	finalDestinationDir: string
): Promise< string[] > {
	const mysql = isMysqlSite( site.path ) ? await readSiteMysqlDatabase( site.path ) : undefined;
	const tables = mysql ? await listMysqlTables( mysql ) : await listSqliteTables( site );

	// A pulled site uses the remote's table prefix, so its users tables aren't always wp_users and
	// wp_usermeta.
	await using prefixCommand = await runWpCliCommand( site, [ 'config', 'get', 'table_prefix' ], {
		phpVersion: DEFAULT_PHP_VERSION,
	} );
	const tablePrefix = ( await prefixCommand.response.stdoutText ).trim();
	if ( ( await prefixCommand.response.exitCode ) !== 0 || ! tablePrefix ) {
		throw await createDatabaseExportError(
			__( 'Could not read the table prefix from wp-config.php' ),
			prefixCommand.response.stderrText
		);
	}

	const tmpFiles: string[] = [];

	for ( const table of tables ) {
		if ( table === `${ tablePrefix }users` || table === `${ tablePrefix }usermeta` ) {
			// Skip the users tables as they are not needed
			continue;
		}

		const fileName = `${ table }.sql`;
		if ( mysql ) {
			const finalDestination = path.join( finalDestinationDir, fileName );
			await exportMysqlTables( mysql, finalDestination, [ table ] );
			tmpFiles.push( finalDestination );
			continue;
		}

		// Execute the command to export directly to a temporary file in the project directory
		await using command = await runWpCliCommand(
			site,
			[
				'sqlite',
				'export',
				fileName,
				`--tables=${ table }`,
				'--enable-ast-driver',
				'--skip-plugins',
				'--skip-themes',
			],
			{
				requireSqliteCliCommand: true,
				phpVersion: DEFAULT_PHP_VERSION,
			}
		);

		const exitCode = await command.response.exitCode;
		if ( exitCode !== 0 ) {
			throw await createDatabaseExportError(
				sprintf( __( 'Database export failed for table %s' ), table ),
				command.response.stderrText
			);
		}

		const tempFilePath = path.join( site.path, fileName );
		const finalDestination = path.join( finalDestinationDir, fileName );
		await move( tempFilePath, finalDestination );

		tmpFiles.push( finalDestination );
	}

	return tmpFiles;
}
