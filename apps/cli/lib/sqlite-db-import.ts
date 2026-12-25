import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __, sprintf } from '@wordpress/i18n';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { DatabaseSync } from 'node:sqlite';

const SQLITE_SIDECARS = [ '-wal', '-shm' ] as const;
const SQLITE_BUSY_TIMEOUT_MS = 5000;

export type SqliteDbImportResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
};

type DbImportRequest = {
	file: string;
	skipOptimization: boolean;
};

/**
 * WP-CLI `db import` on a SQLite site. Returns null when the args are a different command
 * or the site is on MySQL, so the caller can keep using WP-CLI.
 */
export async function maybeImportSqliteDatabase(
	site: ConfigSite,
	args: string[],
	options: { stdin?: NodeJS.ReadableStream } = {}
): Promise< SqliteDbImportResult | null > {
	const request = parseDbImportArgs( args );
	if ( ! request || ! needsSqliteSetup( site.path ) ) {
		return null;
	}

	return importSqliteDatabase( site, request, options.stdin ?? process.stdin );
}

export function parseDbImportArgs( args: string[] ): DbImportRequest | null {
	const positional: string[] = [];
	let skipOptimization = false;

	for ( const arg of args ) {
		if ( arg === '--skip-optimization' ) {
			skipOptimization = true;
			continue;
		}
		if ( arg.startsWith( '-' ) && arg !== '-' ) {
			continue;
		}
		positional.push( arg );
	}

	if ( positional[ 0 ] !== 'db' || positional[ 1 ] !== 'import' ) {
		return null;
	}

	return {
		file: positional[ 2 ] ?? '',
		skipOptimization,
	};
}

export function looksLikeMysqlDump( sql: string ): boolean {
	if (
		/^\s*--\s+(MySQL|MariaDB) dump/im.test( sql ) ||
		/\/\*!\d{5}/.test( sql ) ||
		/\bLOCK TABLES\b/i.test( sql ) ||
		/\bSET\s+NAMES\b/i.test( sql ) ||
		/\bSET\s+@OLD_/i.test( sql )
	) {
		return true;
	}

	const createTables = sql.match( /CREATE\s+TABLE[\s\S]*?;/gi ) ?? [];
	return createTables.some( ( statement ) =>
		/\bENGINE\s*=|\bAUTO_INCREMENT\b|\bDEFAULT CHARSET\s*=|\bUNSIGNED\b|\bCOLLATE\s*=/i.test(
			statement
		)
	);
}

async function importSqliteDatabase(
	site: ConfigSite,
	request: DbImportRequest,
	stdin: NodeJS.ReadableStream
): Promise< SqliteDbImportResult > {
	const dbPath = getSqliteDatabasePath( site.path );
	if ( ! fs.existsSync( dbPath ) ) {
		return fail( __( 'Database does not exist.' ) );
	}

	if ( ! request.file ) {
		return fail( __( 'Please provide a file to import.' ) );
	}

	const importedFrom = request.file === '-' ? 'STDIN' : request.file;
	let contents: string;
	try {
		contents =
			request.file === '-'
				? await readStream( stdin )
				: await fs.promises.readFile( resolveImportPath( site.path, request.file ), 'utf8' );
	} catch {
		return fail( sprintf( __( 'Import file missing or not readable: %s' ), importedFrom ) );
	}

	if ( looksLikeMysqlDump( contents ) ) {
		return fail(
			sprintf(
				/* translators: 1: SQL dump path, 2: the same path for the studio import command */
				__(
					"'%1$s' is a MySQL dump. WordPress Studio SQLite sites cannot import MySQL dumps with `wp db import`. Use `studio import %2$s` instead."
				),
				importedFrom,
				importedFrom
			)
		);
	}

	if ( /^[ \t]*\.(?![0-9])/m.test( contents ) ) {
		return fail( __( 'SQLite dot-commands are not allowed in import files.' ) );
	}

	const backupDir = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-db-import-' ) );
	const backupPath = path.join( backupDir, 'backup.sqlite' );
	let database: DatabaseSync | undefined;

	try {
		const { backup, DatabaseSync } = await import( 'node:sqlite' );
		database = new DatabaseSync( dbPath, { timeout: SQLITE_BUSY_TIMEOUT_MS } );
		database.exec( `PRAGMA busy_timeout = ${ SQLITE_BUSY_TIMEOUT_MS }` );
		await backup( database, backupPath );

		try {
			if ( ! request.skipOptimization ) {
				database.exec( 'PRAGMA foreign_keys=OFF' );
				database.exec( 'PRAGMA ignore_check_constraints=ON' );
				database.exec( 'PRAGMA synchronous=OFF' );
			}
			database.exec( transformImportSql( contents ) );
		} catch ( error ) {
			closeDatabase( database );
			database = undefined;
			await restoreDatabase( dbPath, backupPath );
			return fail( importFailureMessage( importedFrom, error ) );
		}

		return {
			exitCode: 0,
			stdout: sprintf( __( "Success: Imported from '%s'." ), importedFrom ) + '\n',
			stderr: '',
		};
	} catch ( error ) {
		closeDatabase( database );
		database = undefined;
		if ( fs.existsSync( backupPath ) ) {
			await restoreDatabase( dbPath, backupPath );
		}
		throw error;
	} finally {
		closeDatabase( database );
		await fs.promises.rm( backupDir, { recursive: true, force: true } );
	}
}

function fail( message: string ): SqliteDbImportResult {
	return {
		exitCode: 1,
		stdout: '',
		stderr: `Error: ${ message }\n`,
	};
}

function importFailureMessage( importedFrom: string, error: unknown ): string {
	const detail = error instanceof Error ? error.message.trim() : String( error ).trim();
	if ( ! detail ) {
		return sprintf(
			__( "Could not import '%s'. The existing database was left unchanged." ),
			importedFrom
		);
	}

	return sprintf(
		/* translators: 1: SQL dump path, 2: SQLite error text */
		__( "Could not import '%1$s'. The existing database was left unchanged.\n%2$s" ),
		importedFrom,
		detail
	);
}

function resolveImportPath( sitePath: string, file: string ): string {
	return path.isAbsolute( file ) ? file : path.resolve( sitePath, file );
}

function getSqliteDatabasePath( sitePath: string ): string {
	return path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
}

function transformImportSql( contents: string ): string {
	let sql = contents.replace( /INSERT INTO/g, 'INSERT OR IGNORE INTO' );
	sql = sql.replace( /\bCREATE TABLE (?!IF NOT EXISTS\b)/gi, 'CREATE TABLE IF NOT EXISTS ' );
	sql = sql.replace( /\bCREATE TRIGGER (?!IF NOT EXISTS\b)/gi, 'CREATE TRIGGER IF NOT EXISTS ' );
	sql = sql.replace( /\bCREATE VIEW (?!IF NOT EXISTS\b)/gi, 'CREATE VIEW IF NOT EXISTS ' );
	sql = sql.replace( /\bCREATE INDEX (?!IF NOT EXISTS\b)/gi, 'CREATE INDEX IF NOT EXISTS ' );
	return sql.replace(
		/\bCREATE UNIQUE INDEX (?!IF NOT EXISTS\b)/gi,
		'CREATE UNIQUE INDEX IF NOT EXISTS '
	);
}

async function restoreDatabase( dbPath: string, backupPath: string ): Promise< void > {
	await fs.promises.copyFile( backupPath, dbPath );
	for ( const suffix of SQLITE_SIDECARS ) {
		await fs.promises.rm( `${ dbPath }${ suffix }`, { force: true } );
	}
}

function closeDatabase( database: DatabaseSync | undefined ): void {
	if ( ! database ) {
		return;
	}
	try {
		database.close();
	} catch {
		// The import already failed; restore still needs the handle released.
	}
}

async function readStream( stream: NodeJS.ReadableStream ): Promise< string > {
	const chunks: Buffer[] = [];
	for await ( const chunk of stream ) {
		chunks.push( Buffer.isBuffer( chunk ) ? chunk : Buffer.from( chunk ) );
	}
	return Buffer.concat( chunks ).toString( 'utf8' );
}
