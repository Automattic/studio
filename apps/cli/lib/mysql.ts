import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { EXPORT_SQL, IMPORT_SQL } from '@studio/providers/mysql-backup';
import { __, sprintf } from '@wordpress/i18n';
import { getWpCliPharPath } from 'cli/lib/dependency-management/paths';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { PhpCommandError, runPhpCommand } from 'cli/lib/native-php/php-process';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import { ExpectedLoggerError, LoggerError } from 'cli/lib/logger-error';
import type { MysqlDatabase } from '@studio/common/sites/create';

export type { MysqlDatabase };

/** The database a site runs on. Another site can share it, with another table prefix. */
export type SiteMysqlDatabase = MysqlDatabase & { tablePrefix: string };

const MYSQL_SCRIPT_PATH = path.resolve( import.meta.dirname, 'php', 'mysql.php' );

/** A site Studio skips SQLite setup for runs on the MySQL server its wp-config.php names. */
export function isMysqlSite( sitePath: string ): boolean {
	return ! needsSqliteSetup( sitePath );
}

export function assertRunsOnSqlite( sitePath: string ): void {
	if ( isMysqlSite( sitePath ) ) {
		throw new ExpectedLoggerError( __( 'This isn’t supported for MySQL sites yet.' ) );
	}
}

/** Reads DB_HOST the way WordPress does (`wpdb::parse_db_host`). */
export function parseDbHost( dbHost: string ): { host: string; port?: number; socket?: string } {
	const [ , address, socket ] = /^(.*?)(?::(\/.*))?$/.exec( dbHost.trim() )!;
	const isIpv6 = address.split( ':' ).length > 2;
	const [ , host = '', port ] =
		( isIpv6
			? /^\[?([0-9a-f:]+)(?:\]:(\d+))?/i.exec( address )
			: /^([^:/]*)(?::(\d+))?/.exec( address ) ) ?? [];
	return {
		host: isIpv6 ? `[${ host }]` : host || 'localhost',
		...( port ? { port: Number( port ) } : {} ),
		...( socket ? { socket } : {} ),
	};
}

/** Runs a command of `php/mysql.php` on the database and returns what it prints. */
async function runMysqlCommand(
	database: MysqlDatabase,
	args: string[],
	env?: NodeJS.ProcessEnv
): Promise< string > {
	await ensurePhpBinaryAvailable( DEFAULT_PHP_VERSION );
	const { user, password, name } = database;
	const address = parseDbHost( database.host );
	try {
		const { stdout } = await runPhpCommand( [ MYSQL_SCRIPT_PATH, ...args ], {
			phpVersion: DEFAULT_PHP_VERSION,
			mode: 'capture',
			env: {
				...env,
				STUDIO_MYSQL: JSON.stringify( { user, password, name, ...address } ),
			},
		} );
		return stdout;
	} catch ( error ) {
		let reason = error instanceof PhpCommandError ? error.stderr.trim() : String( error );
		if ( address.host === 'localhost' && reason === 'No such file or directory' ) {
			reason = __(
				'No MySQL socket was found on this computer. To connect to a port, use 127.0.0.1 instead of localhost.'
			);
		}
		throw new ExpectedLoggerError(
			sprintf(
				// translators: 1: database name, 2: MySQL host, 3: the server's error message
				__( 'MySQL database "%1$s" on %2$s: %3$s' ),
				database.name,
				database.host,
				reason
			)
		);
	}
}

/** Creates the database if it doesn't exist, and returns whether it has no tables. */
export async function createMysqlDatabase( database: MysqlDatabase ): Promise< boolean > {
	return JSON.parse( await runMysqlCommand( database, [ 'create' ] ) ).length === 0;
}

/** The database the site's wp-config.php points at. */
export async function readSiteMysqlDatabase( sitePath: string ): Promise< SiteMysqlDatabase > {
	let output: string;
	try {
		await ensurePhpBinaryAvailable( DEFAULT_PHP_VERSION );
		( { stdout: output } = await runPhpCommand(
			[
				getWpCliPharPath(),
				'config',
				'list',
				'DB_',
				'table_prefix',
				'--format=json',
				`--path=${ sitePath }`,
			],
			{ phpVersion: DEFAULT_PHP_VERSION, mode: 'capture' }
		) );
	} catch ( error ) {
		throw new LoggerError(
			__( 'Could not read the database settings from wp-config.php' ),
			error as Error
		);
	}
	const values = Object.fromEntries(
		( parseJsonFromPhpOutput( output ) as { name: string; value: unknown }[] ).map(
			( { name, value } ) => [ name, String( value ?? '' ) ]
		)
	);
	return {
		host: values.DB_HOST ?? '',
		user: values.DB_USER ?? '',
		password: values.DB_PASSWORD ?? '',
		name: values.DB_NAME ?? '',
		tablePrefix: values.table_prefix ?? '',
	};
}

/** The database's tables, or the site's own when it's a site's database. */
export async function listMysqlTables(
	database: MysqlDatabase | SiteMysqlDatabase
): Promise< string[] > {
	const tables: string[] = JSON.parse( await runMysqlCommand( database, [ 'tables' ] ) );
	// Servers on macOS and Windows can store table names in lowercase.
	const prefix = 'tablePrefix' in database ? database.tablePrefix.toLowerCase() : '';
	return tables.filter( ( table ) => table.toLowerCase().startsWith( prefix ) );
}

export async function dropMysqlTables( database: MysqlDatabase | SiteMysqlDatabase ) {
	await runMysqlCommand( database, [ 'drop', ...( await listMysqlTables( database ) ) ] );
}

/** Hashes the rows of the site's tables, except the ones WordPress rewrites on its own. */
export async function hashMysqlTables( database: SiteMysqlDatabase ): Promise< string > {
	return runMysqlCommand( database, [ 'hash', ...( await listMysqlTables( database ) ) ] );
}

/** Writes the tables to `file`, which keeps what it had when the export fails. */
export async function exportMysqlTables( database: MysqlDatabase, file: string, tables: string[] ) {
	const partial = `${ file }.${ randomUUID() }.partial`;
	try {
		await runMysqlCommand( database, [ 'run' ], {
			STUDIO_SCRIPT: EXPORT_SQL,
			STUDIO_FILE: partial,
			STUDIO_TABLES: tables.join( ',' ),
			STUDIO_PORTABLE: '1',
		} );
		await fs.rename( partial, file );
	} finally {
		await fs.rm( partial, { force: true } );
	}
}

export async function importMysqlFile( database: MysqlDatabase, file: string ) {
	await runMysqlCommand( database, [ 'run' ], { STUDIO_SCRIPT: IMPORT_SQL, STUDIO_FILE: file } );
}
