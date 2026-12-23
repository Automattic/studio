import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __, sprintf } from '@wordpress/i18n';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const SQLITE_SIDECARS = [ '', '-wal', '-shm' ] as const;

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

	const sqlite3 = await findSqlite3();
	if ( ! sqlite3 ) {
		return fail(
			__(
				'The sqlite3 CLI binary could not be found. Please ensure it is installed and available on your PATH.'
			)
		);
	}

	const backupDir = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-db-import-' ) );
	try {
		await checkpointDatabase( sqlite3, dbPath );
		await backupDatabase( dbPath, backupDir );

		const importFile = path.join( backupDir, `${ randomUUID() }.sql` );
		await fs.promises.writeFile( importFile, buildImportSql( contents, request.skipOptimization ) );

		const result = await runSqlite3( sqlite3, [ dbPath ], importFile );
		if ( result.exitCode !== 0 ) {
			await restoreDatabase( dbPath, backupDir );
			const detail = result.stderr.trim() || result.stdout.trim();
			return fail(
				detail
					? sprintf(
							/* translators: 1: SQL dump path, 2: sqlite3 error text */
							__( "Could not import '%1$s'. The existing database was left unchanged.\n%2$s" ),
							importedFrom,
							detail
					  )
					: sprintf(
							__( "Could not import '%s'. The existing database was left unchanged." ),
							importedFrom
					  )
			);
		}

		return {
			exitCode: 0,
			stdout: sprintf( __( "Success: Imported from '%s'." ), importedFrom ) + '\n',
			stderr: result.stderr,
		};
	} catch ( error ) {
		await restoreDatabase( dbPath, backupDir );
		throw error;
	} finally {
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

function resolveImportPath( sitePath: string, file: string ): string {
	return path.isAbsolute( file ) ? file : path.resolve( sitePath, file );
}

function getSqliteDatabasePath( sitePath: string ): string {
	return path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
}

function buildImportSql( contents: string, skipOptimization: boolean ): string {
	let sql = contents.replace( /INSERT INTO/g, 'INSERT OR IGNORE INTO' );
	sql = sql.replace( /\bCREATE TABLE (?!IF NOT EXISTS\b)/gi, 'CREATE TABLE IF NOT EXISTS ' );
	sql = sql.replace( /\bCREATE TRIGGER (?!IF NOT EXISTS\b)/gi, 'CREATE TRIGGER IF NOT EXISTS ' );
	sql = sql.replace( /\bCREATE VIEW (?!IF NOT EXISTS\b)/gi, 'CREATE VIEW IF NOT EXISTS ' );
	sql = sql.replace( /\bCREATE INDEX (?!IF NOT EXISTS\b)/gi, 'CREATE INDEX IF NOT EXISTS ' );
	sql = sql.replace(
		/\bCREATE UNIQUE INDEX (?!IF NOT EXISTS\b)/gi,
		'CREATE UNIQUE INDEX IF NOT EXISTS '
	);

	const lines = [ '.bail on' ];
	if ( ! skipOptimization ) {
		lines.push(
			'PRAGMA foreign_keys=OFF;',
			'PRAGMA ignore_check_constraints=ON;',
			'PRAGMA synchronous=OFF;',
			'PRAGMA journal_mode=MEMORY;'
		);
	}
	lines.push( sql );
	return lines.join( '\n' );
}

async function findSqlite3(): Promise< string | null > {
	const binary = process.platform === 'win32' ? 'sqlite3.exe' : 'sqlite3';
	const result = await runProcess( binary, [ '--version' ] );
	return result.exitCode === 0 ? binary : null;
}

async function checkpointDatabase( sqlite3: string, dbPath: string ): Promise< void > {
	await runSqlite3( sqlite3, [ dbPath, 'PRAGMA wal_checkpoint(TRUNCATE);' ] );
}

async function backupDatabase( dbPath: string, backupDir: string ): Promise< void > {
	for ( const suffix of SQLITE_SIDECARS ) {
		const source = `${ dbPath }${ suffix }`;
		if ( fs.existsSync( source ) ) {
			await fs.promises.copyFile( source, path.join( backupDir, path.basename( source ) ) );
		}
	}
}

async function restoreDatabase( dbPath: string, backupDir: string ): Promise< void > {
	for ( const suffix of SQLITE_SIDECARS ) {
		const destination = `${ dbPath }${ suffix }`;
		const backup = path.join( backupDir, path.basename( destination ) );
		if ( fs.existsSync( backup ) ) {
			await fs.promises.copyFile( backup, destination );
		} else if ( suffix && fs.existsSync( destination ) ) {
			await fs.promises.rm( destination, { force: true } );
		}
	}
}

async function runSqlite3(
	sqlite3: string,
	args: string[],
	initFile?: string
): Promise< { exitCode: number; stdout: string; stderr: string } > {
	const sqliteArgs = initFile ? [ '-init', initFile, ...args, '.exit' ] : args;
	return runProcess( sqlite3, sqliteArgs );
}

function runProcess(
	command: string,
	args: string[]
): Promise< { exitCode: number; stdout: string; stderr: string } > {
	return new Promise( ( resolve ) => {
		const child = spawn( command, args, { stdio: [ 'ignore', 'pipe', 'pipe' ] } );
		let stdout = '';
		let stderr = '';
		child.stdout.on( 'data', ( chunk ) => {
			stdout += chunk.toString();
		} );
		child.stderr.on( 'data', ( chunk ) => {
			stderr += chunk.toString();
		} );
		child.on( 'error', () => {
			resolve( { exitCode: 1, stdout, stderr } );
		} );
		child.on( 'close', ( code ) => {
			resolve( { exitCode: code ?? 1, stdout, stderr } );
		} );
	} );
}

async function readStream( stream: NodeJS.ReadableStream ): Promise< string > {
	const chunks: Buffer[] = [];
	for await ( const chunk of stream ) {
		chunks.push( Buffer.isBuffer( chunk ) ? chunk : Buffer.from( chunk ) );
	}
	return Buffer.concat( chunks ).toString( 'utf8' );
}
