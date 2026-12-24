import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { EXPORT_SQL, IMPORT_SQL } from '@studio/providers/mysql-backup';
import { __, sprintf } from '@wordpress/i18n';
import { runWpCliCommand } from './run-wp-cli-command';
import { summarizeWpCliStderr } from './wp-cli-stderr';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

type DatabaseBackup = NonNullable< NonNullable< ConfigSite[ 'pendingPortChange' ] >[ 'database' ] >;

const getBackupRoot = () => path.join( getConfigDirectory(), 'port-changes' );

async function runDatabaseCommand(
	site: ConfigSite,
	args: string[],
	failureMessage: string,
	env?: NodeJS.ProcessEnv
) {
	await using command = await runWpCliCommand(
		site,
		[ ...args, '--skip-plugins', '--skip-themes' ],
		{ phpVersion: resolveSupportedPhpVersion( site.phpVersion ), env }
	);
	const { stdoutText, stderrText, exitCode } = command.response;
	const [ output, stderr, code ] = await Promise.all( [ stdoutText, stderrText, exitCode ] );
	if ( code !== 0 ) {
		throw new LoggerError( failureMessage, new Error( summarizeWpCliStderr( stderr || output ) ) );
	}
	return output.trim();
}

async function copySqliteDatabase( source: string, destination: string ): Promise< void > {
	const { backup, DatabaseSync } = await import( 'node:sqlite' );
	using database = new DatabaseSync( source, { readOnly: true, timeout: 5000 } );
	await backup( database, destination );
}

export async function backUpSiteDatabase( site: ConfigSite ): Promise< DatabaseBackup > {
	const backupRoot = getBackupRoot();
	await mkdir( backupRoot, { recursive: true } );
	const folder = await mkdtemp( path.join( backupRoot, 'backup-' ) );
	const failureMessage = __( 'Could not back up the site database.' );
	try {
		const { sqliteFile, hasSqlClients } = parseJsonFromPhpOutput< {
			sqliteFile: string | null;
			hasSqlClients: boolean;
		} >(
			await runDatabaseCommand(
				site,
				[
					'eval',
					String.raw`echo wp_json_encode( array(
						'sqliteFile' => defined( 'FQDB' ) ? FQDB : null,
						'hasSqlClients' => ! defined( 'FQDB' )
							&& (bool) \WP_CLI\Utils\get_sql_dump_command()
							&& (bool) \WP_CLI\Utils\get_mysql_binary_path(),
					) );`,
				],
				failureMessage
			)
		);
		if ( sqliteFile ) {
			const databasePath = path.resolve( site.path, sqliteFile );
			await copySqliteDatabase( databasePath, path.join( folder, 'backup.sqlite' ) );
			return { folder, sqliteFile: databasePath };
		}

		const tables = await runDatabaseCommand(
			site,
			[ 'db', 'tables', '--all-tables-with-prefix', '--format=csv' ],
			failureMessage
		);
		if ( ! tables ) {
			throw new LoggerError( failureMessage );
		}
		const backupFile = path.join( folder, 'backup.sql' );
		if ( hasSqlClients ) {
			await runDatabaseCommand(
				site,
				[
					'db',
					'export',
					backupFile,
					`--tables=${ tables }`,
					'--add-drop-table',
					'--single-transaction',
				],
				failureMessage
			);
		} else {
			await runDatabaseCommand( site, [ 'eval', EXPORT_SQL ], failureMessage, {
				STUDIO_FILE: backupFile,
				STUDIO_TABLES: tables,
			} );
		}
		return { folder, phpDump: ! hasSqlClients };
	} catch ( error ) {
		await discardSiteDatabaseBackup( { folder } ).catch( console.error );
		throw new LoggerError( failureMessage, error );
	}
}

export async function restoreSiteDatabase( site: ConfigSite, backup: DatabaseBackup ) {
	if ( backup.sqliteFile ) {
		await copySqliteDatabase( path.join( backup.folder, 'backup.sqlite' ), backup.sqliteFile );
		return;
	}
	const backupFile = path.join( backup.folder, 'backup.sql' );
	const failureMessage = __( 'Could not restore the site database.' );
	if ( backup.phpDump ) {
		await runDatabaseCommand( site, [ 'eval', IMPORT_SQL ], failureMessage, {
			STUDIO_FILE: backupFile,
		} );
	} else {
		await runDatabaseCommand( site, [ 'db', 'import', backupFile ], failureMessage );
	}
}

export async function discardSiteDatabaseBackup( backup: DatabaseBackup ) {
	if ( path.dirname( backup.folder ) !== getBackupRoot() ) {
		throw new Error( 'Invalid site database backup location' );
	}
	await rm( backup.folder, { force: true, recursive: true } );
}

export async function migrateSiteAddress( site: ConfigSite, from: string, to: string ) {
	const escapeSlashes = ( value: string ) => value.replace( /[\\/]/g, '\\$&' );
	const escapeRegex = ( value: string ) => value.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
	const failureMessage = sprintf( __( 'Could not update links to %s.' ), from );
	for ( const format of [ ( value: string ) => value, encodeURIComponent, escapeSlashes ] ) {
		const replacements = [
			[ escapeRegex( format( from ) ), format( to ) ],
			[
				// The colon excludes the same URL with a scheme, including a different scheme.
				`(?<!${ escapeRegex( format( ':' ) ) })${ escapeRegex(
					format( from.slice( from.indexOf( '//' ) ) )
				) }`,
				format( to.slice( to.indexOf( '//' ) ) ),
			],
		];
		for ( const [ pattern, replacement ] of replacements ) {
			await runDatabaseCommand(
				site,
				[
					'search-replace',
					`${ pattern }(?![\\w.:-])`,
					replacement.replace( /\\/g, '\\\\' ),
					'--regex',
					'--regex-flags=i',
					'--precise',
					'--all-tables-with-prefix',
					'--skip-columns=guid',
				],
				failureMessage
			);
		}
	}
}
