import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { __, sprintf } from '@wordpress/i18n';
import { getWpCliPharPath } from 'cli/lib/dependency-management/paths';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { PhpCommandError, runPhpCommand } from 'cli/lib/native-php/php-process';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { MysqlDatabase } from '@studio/common/sites/create';

export type { MysqlDatabase };

const MYSQL_SCRIPT_PATH = path.resolve( import.meta.dirname, 'php', 'mysql.php' );

export function isMysqlSite( site: Pick< ConfigSite, 'databaseEngine' > ): boolean {
	return site.databaseEngine === 'mysql';
}

// A preview's archive carries the site's SQLite file.
export function assertPreviewSupported( site: Pick< ConfigSite, 'databaseEngine' > ): void {
	if ( isMysqlSite( site ) ) {
		throw new LoggerError( __( 'Studio can’t preview a site that runs on a MySQL server yet.' ) );
	}
}

export function parseDbHost( dbHost: string ): { host: string; port?: number; socket?: string } {
	const [ host, rest ] = dbHost.trim().split( /:(.*)/ );
	if ( rest && /^\d+$/.test( rest ) ) {
		return { host, port: Number( rest ) };
	}
	return rest ? { host, socket: rest } : { host };
}

/** Runs a command of `php/mysql.php` on the database and returns what it prints. */
export async function runMysqlCommand(
	database: MysqlDatabase,
	args: string[]
): Promise< string > {
	await ensurePhpBinaryAvailable( DEFAULT_PHP_VERSION );
	try {
		const { stdout } = await runPhpCommand( [ MYSQL_SCRIPT_PATH, ...args ], {
			phpVersion: DEFAULT_PHP_VERSION,
			mode: 'capture',
			env: { STUDIO_MYSQL: JSON.stringify( { ...database, ...parseDbHost( database.host ) } ) },
		} );
		return stdout;
	} catch ( error ) {
		const reason = error instanceof PhpCommandError ? error.stderr.trim() : String( error );
		throw new LoggerError(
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

/** The database the site's wp-config.php points at. */
export async function readSiteMysqlDatabase( sitePath: string ): Promise< MysqlDatabase > {
	let output: string;
	try {
		await ensurePhpBinaryAvailable( DEFAULT_PHP_VERSION );
		( { stdout: output } = await runPhpCommand(
			[ getWpCliPharPath(), 'config', 'list', 'DB_', '--format=json', `--path=${ sitePath }` ],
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
	};
}

export async function listMysqlTables( database: MysqlDatabase ): Promise< string[] > {
	return JSON.parse( await runMysqlCommand( database, [ 'tables' ] ) );
}
