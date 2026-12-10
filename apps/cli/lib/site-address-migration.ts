import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import { __, sprintf } from '@wordpress/i18n';
import { getFullyResolvedTmpDirPath } from './native-php/tmp-dir';
import { runWpCliCommand } from './run-wp-cli-command';
import { summarizeWpCliStderr } from './wp-cli-stderr';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

async function runDatabaseCommand( site: ConfigSite, args: string[], failureMessage: string ) {
	await using command = await runWpCliCommand(
		site,
		[ ...args, '--skip-plugins', '--skip-themes' ],
		{ phpVersion: resolveSupportedPhpVersion( site.phpVersion ) }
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

export async function backUpSiteDatabase( site: ConfigSite ) {
	const folder = await mkdtemp( path.join( getFullyResolvedTmpDirPath(), 'studio-port-change-' ) );
	const discard = () => rm( folder, { force: true, recursive: true } );
	const failureMessage = __( 'Could not back up the site database.' );
	try {
		const sqliteFile = parseJsonFromPhpOutput< string | null >(
			await runDatabaseCommand(
				site,
				[ 'eval', 'echo wp_json_encode( defined( "FQDB" ) ? FQDB : null );' ],
				failureMessage
			)
		);
		if ( sqliteFile ) {
			const backupFile = path.join( folder, 'backup.sqlite' );
			await copySqliteDatabase( sqliteFile, backupFile );
			return { folder, discard, restore: () => copySqliteDatabase( backupFile, sqliteFile ) };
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
		return {
			folder,
			discard,
			restore: () =>
				runDatabaseCommand(
					site,
					[ 'db', 'import', backupFile ],
					__( 'Could not restore the site database.' )
				),
		};
	} catch ( error ) {
		await discard().catch( console.error );
		throw new LoggerError( failureMessage, error );
	}
}

export async function migrateSiteAddress( site: ConfigSite, from: string, to: string ) {
	const escapeSlashes = ( value: string ) => value.replace( /[\\/]/g, '\\$&' );
	const failureMessage = sprintf( __( 'Could not update links to %s.' ), from );
	for ( const format of [ ( value: string ) => value, encodeURIComponent, escapeSlashes ] ) {
		const escapedFrom = format( from ).replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
		await runDatabaseCommand(
			site,
			[
				'search-replace',
				`${ escapedFrom }(?![\\w.:-])`,
				format( to ).replace( /\\/g, '\\\\' ),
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
