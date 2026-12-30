import fs from 'node:fs/promises';
import path from 'path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { generateBackupFilename } from '@studio/common/lib/generate-backup-filename';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { __, sprintf } from '@wordpress/i18n';
import { move } from 'fs-extra';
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

// Match the phase of `sqlite export`. Loading WordPress would run the site's plugins during a push.
// Keep table names out of PHP source and argv, which also has a length limit on Windows.
const exportTables = `WP_CLI::add_command( 'studio-export-tables', static function () {
	$dir = getenv( 'STUDIO_TABLE_EXPORT_DIR' );
	$tables = json_decode( file_get_contents( $dir . '/tables.json' ), true, 512, JSON_THROW_ON_ERROR );
	foreach ( $tables as $index => $table ) {
		echo 'studio-table:' . $index . PHP_EOL;
		WP_CLI::run_command(
			[ 'sqlite', 'export', "$dir/$index.sql" ],
			[ 'tables' => $table, 'enable-ast-driver' => true ]
		);
	}
}, [ 'when' => 'after_wp_config_load' ] );`;

export async function exportDatabaseToMultipleFiles(
	site: ConfigSite,
	finalDestinationDir: string
): Promise< string[] > {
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

	let tables: string[];

	try {
		tables = parseJsonFromPhpOutput( tablesStdout );
		// Each table must be a single file name and a single --tables value.
		if (
			! Array.isArray( tables ) ||
			tables.some(
				( table ) =>
					typeof table !== 'string' || ! table || table.includes( '\0' ) || /[/\\,:]/.test( table )
			)
		) {
			throw new Error( 'Invalid table list' );
		}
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

	const included = tables.filter(
		( table ) => table !== `${ tablePrefix }users` && table !== `${ tablePrefix }usermeta`
	);
	if ( ! included.length ) {
		return [];
	}

	const directory = await fs.mkdtemp( path.join( finalDestinationDir, 'tables-' ) );
	const files: string[] = [];
	try {
		await fs.writeFile( path.join( directory, 'tables.json' ), JSON.stringify( included ) );
		await using batch = await runWpCliCommand(
			site,
			[
				'studio-export-tables',
				`--exec=${ exportTables }`,
				'--skip-plugins',
				'--skip-themes',
				'--quiet',
			],
			{
				requireSqliteCliCommand: true,
				phpVersion: DEFAULT_PHP_VERSION,
				env: { STUDIO_TABLE_EXPORT_DIR: directory },
			}
		);

		if ( ( await batch.response.exitCode ) !== 0 ) {
			const output = await batch.response.stdoutText;
			const last = [ ...output.matchAll( /^studio-table:(\d+)$/gm ) ].at( -1 );
			const table = last && included[ Number( last[ 1 ] ) ];
			throw await createDatabaseExportError(
				table
					? sprintf( __( 'Database export failed for table %s' ), table )
					: __( 'Database export failed' ),
				batch.response.stderrText
			);
		}

		for ( const [ index, table ] of included.entries() ) {
			const destination = path.join( finalDestinationDir, `${ table }.sql` );
			await move( path.join( directory, `${ index }.sql` ), destination );
			files.push( destination );
		}
		return files;
	} catch ( error ) {
		await Promise.allSettled( files.map( ( file ) => fs.unlink( file ) ) );
		throw error;
	} finally {
		await fs.rm( directory, { recursive: true, force: true } );
	}
}
