import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __, sprintf } from '@wordpress/i18n';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { DatabaseSyncOptions } from 'node:sqlite';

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
	// WP-CLI documents the command.
	if ( args.includes( '--help' ) ) {
		return null;
	}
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

/**
 * Whether a file SQLite refused is a MySQL dump, to say so. It can't decide that before the import:
 * the tables the SQLite driver adds to a site, and posts about MySQL, hold the same words.
 */
function looksLikeMysqlDump( sql: string ): boolean {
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
	} catch ( error ) {
		return fail(
			`${ sprintf( __( 'Import file missing or not readable: %s' ), importedFrom ) } (${
				error instanceof Error ? error.message : String( error )
			})`
		);
	}

	if ( /^[ \t]*\.(?![0-9])/m.test( contents ) ) {
		return fail( __( 'SQLite dot-commands are not allowed in import files.' ) );
	}

	// The import runs on a copy, which replaces the site's database only once it has worked.
	const tempDir = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-db-import-' ) );
	const copyPath = path.join( tempDir, 'import.sqlite' );
	const { DatabaseSync } = await import( 'node:sqlite' );

	try {
		await copyDatabase( dbPath, copyPath );
		// A SQLite dump writes to `sqlite_sequence`, which Node's defensive mode refuses. `@types/node`
		// doesn't know the option yet.
		const copy = new DatabaseSync( copyPath, { defensive: false } as DatabaseSyncOptions );
		try {
			if ( ! request.skipOptimization ) {
				copy.exec( 'PRAGMA foreign_keys=OFF' );
				copy.exec( 'PRAGMA ignore_check_constraints=ON' );
				copy.exec( 'PRAGMA synchronous=OFF' );
			}
			copy.exec( transformImportSql( contents ) );
		} catch ( error ) {
			return fail(
				looksLikeMysqlDump( contents )
					? mysqlDumpMessage( request.file, importedFrom )
					: importFailureMessage( importedFrom, error )
			);
		} finally {
			copy.close();
		}
		await copyDatabase( copyPath, dbPath );
		return {
			exitCode: 0,
			stdout: sprintf( __( "Success: Imported from '%s'." ), importedFrom ) + '\n',
			stderr: '',
		};
	} finally {
		await fs.promises.rm( tempDir, { recursive: true, force: true } );
	}
}

// SQLite copies it in one transaction, so a site that is running never reads half of it.
async function copyDatabase( from: string, to: string ): Promise< void > {
	const { backup, DatabaseSync } = await import( 'node:sqlite' );
	const source = new DatabaseSync( from, { timeout: SQLITE_BUSY_TIMEOUT_MS } );
	try {
		await backup( source, to );
	} finally {
		source.close();
	}
}

function mysqlDumpMessage( file: string, importedFrom: string ): string {
	return sprintf(
		/* translators: 1: SQL dump path, 2: the same path for the studio import command */
		__(
			"'%1$s' is a MySQL dump, which `wp db import` can't read on this site. The existing database was left unchanged. Use `studio import %2$s` instead."
		),
		importedFrom,
		file === '-' ? __( '<file>' ) : file
	);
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

async function readStream( stream: NodeJS.ReadableStream ): Promise< string > {
	const chunks: Buffer[] = [];
	for await ( const chunk of stream ) {
		chunks.push( Buffer.isBuffer( chunk ) ? chunk : Buffer.from( chunk ) );
	}
	return Buffer.concat( chunks ).toString( 'utf8' );
}
