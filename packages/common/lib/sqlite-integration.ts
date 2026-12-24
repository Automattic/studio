import fs from 'fs';
import path from 'path';
import semver from 'semver';

// Identifies a db.php that Studio generated from db.copy (see the auto-generated
// header in that template). Stock drop-ins are refreshed on every run; custom,
// SQLite-compatible drop-ins are preserved.
const STOCK_DB_DROPIN_MARKER = 'This file is auto-generated and copied from the sqlite plugin.';
// Every SQLite-compatible drop-in defines it.
const SQLITE_DROPIN_CONSTANT = 'SQLITE_DB_DROPIN_VERSION';

// Since sqlite-database-integration 3.1, a database path that isn't configured
// moves wp-content/database/.ht.sqlite into a randomized directory on first load.
// Studio reads the database at the fixed path, so pin it unless the site
// configures its own location.
const DB_PATH_DEFINITION = `if ( ! defined( 'DB_PATH' ) && ! defined( 'FQDB' ) && ! defined( 'FQDBDIR' ) && ! defined( 'DB_DIR' ) && ! defined( 'DB_FILE' ) ) {
	define( 'DB_PATH', __DIR__ . '/database/.ht.sqlite' );
}
`;

// The driver keeps a failed connection to itself, and WordPress then stops later on an
// unrelated "Cannot escape data without an active database connection".
const DB_CONNECTION_CHECK = `
if ( isset( $GLOBALS['wpdb'] ) && ! $GLOBALS['wpdb']->dbh && $GLOBALS['wpdb']->last_error ) {
	// The driver formats the error as HTML and ends it with a backtrace.
	$sqlite_connection_error = html_entity_decode( strip_tags( $GLOBALS['wpdb']->last_error ) );
	$sqlite_connection_error = explode( 'Backtrace:', $sqlite_connection_error )[0];
	$sqlite_connection_error = 'SQLite database connection failed: ' . trim( preg_replace( '/[\\s\\x{00A0}]+/u', ' ', $sqlite_connection_error ) );
	if ( defined( 'WP_CLI' ) && WP_CLI ) {
		WP_CLI::error( $sqlite_connection_error );
	}
	error_log( $sqlite_connection_error );
	wp_die( htmlspecialchars( $sqlite_connection_error, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' ), 'SQLite database error', array( 'response' => 503 ) );
}
`;

export const SQLITE_PLUGIN_DIRNAME = 'sqlite-database-integration';

function hasSqliteDropin( wpContentPath: string ): boolean {
	let content: string;
	try {
		content = fs.readFileSync( path.join( wpContentPath, 'db.php' ), 'utf8' );
	} catch {
		return false;
	}
	return content.includes( STOCK_DB_DROPIN_MARKER ) || content.includes( SQLITE_DROPIN_CONSTANT );
}

/**
 * Whether Studio should (re)install the SQLite integration for this site.
 *
 * A user can run Studio against their own database server (e.g. MySQL) by removing
 * the SQLite drop-in, database, and mu-plugin, then pointing wp-config.php at it
 * (https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-use-wordpress-studio-with-the-mysql-server-of-my-choice).
 * We must not reinstall SQLite over that. But a SQLite site whose db.php drop-in went
 * missing still has its database/mu-plugin, and needs the drop-in restored.
 *
 * So: set up SQLite for a fresh site (no wp-config.php), or whenever any SQLite artifact
 * is still present; skip only when wp-config.php exists and every SQLite artifact is gone.
 * Another plugin's db.php, such as Query Monitor's, isn't one.
 */
export function needsSqliteSetup(
	sitePath: string,
	wpContentPath: string = path.join( sitePath, 'wp-content' )
): boolean {
	return (
		! fs.existsSync( path.join( sitePath, 'wp-config.php' ) ) ||
		fs.existsSync( path.join( wpContentPath, 'database', '.ht.sqlite' ) ) ||
		fs.existsSync( path.join( wpContentPath, 'mu-plugins', SQLITE_PLUGIN_DIRNAME ) ) ||
		hasSqliteDropin( wpContentPath )
	);
}

export abstract class SqliteIntegrationProvider {
	abstract getSqliteDirname(): string;
	protected abstract getSqlitePluginSourcePath(): string;

	async isSqliteIntegrationAvailable(): Promise< boolean > {
		const sqliteSourcePath = this.getSqlitePluginSourcePath();
		const dbCopyPath = path.join( sqliteSourcePath, 'db.copy' );
		return fs.existsSync( sqliteSourcePath ) && fs.existsSync( dbCopyPath );
	}

	/** Keeps a MySQL site on MySQL after a backup of a SQLite site brought these files to it. */
	async removeSqliteIntegration( sitePath: string ): Promise< void > {
		const wpContentPath = path.join( sitePath, 'wp-content' );
		if ( hasSqliteDropin( wpContentPath ) ) {
			await fs.promises.rm( path.join( wpContentPath, 'db.php' ) );
		}
		await fs.promises.rm( path.join( wpContentPath, 'mu-plugins', this.getSqliteDirname() ), {
			recursive: true,
			force: true,
		} );
		await fs.promises.rm( path.join( wpContentPath, 'database', '.ht.sqlite' ), { force: true } );
	}

	/**
	 * Whether to overwrite the existing wp-content/db.php with Studio's stock SQLite
	 * drop-in instead of preserving it.
	 *
	 * A Studio site can only boot through a drop-in the local SQLite runtime understands,
	 * so a db.php is preserved only when it is a custom SQLite-compatible drop-in, identified
	 * by defining SQLITE_DB_DROPIN_VERSION (how the SQLite plugin recognizes it). Replace it
	 * in every other case:
	 *  - missing/unreadable → replace (recreate it so the site can connect)
	 *  - Studio's own stock drop-in → replace (refresh its path and version)
	 *  - a plugin-owned db.php restored from a WordPress.com backup, etc. → replace
	 *  - a custom drop-in defining SQLITE_DB_DROPIN_VERSION → keep (e.g. markdown-database-integration)
	 */
	async shouldReplaceDbDropin( sitePath: string ): Promise< boolean > {
		const dbPhpPath = path.join( sitePath, 'wp-content', 'db.php' );

		let content: string;
		try {
			content = await fs.promises.readFile( dbPhpPath, 'utf8' );
		} catch {
			return true;
		}

		if ( content.includes( STOCK_DB_DROPIN_MARKER ) ) {
			return true;
		}
		return ! content.includes( SQLITE_DROPIN_CONSTANT );
	}

	async getSqliteVersionFromInstallation( sqliteMuPluginPath: string ): Promise< string > {
		try {
			const versionFileContent = await fs.promises.readFile(
				path.join( sqliteMuPluginPath, 'load.php' ),
				'utf8'
			);
			const matches = versionFileContent.match( /\s\*\sVersion:\s*([0-9a-zA-Z.-]+)/ );
			return matches?.[ 1 ] || '';
		} catch ( err ) {
			return '';
		}
	}

	async installSqliteIntegration( sitePath: string ): Promise< void > {
		if ( ! ( await this.isSqliteIntegrationAvailable() ) ) {
			throw new Error( 'SQLite integration files not found.' );
		}

		const wpContentPath = path.join( sitePath, 'wp-content' );
		const databasePath = path.join( wpContentPath, 'database' );
		const sqliteSourcePath = this.getSqlitePluginSourcePath();
		const sqliteDirname = this.getSqliteDirname();
		const sqliteDestPath = path.join( wpContentPath, 'mu-plugins', sqliteDirname );

		// Never put an older driver back over a database a newer Studio may have migrated: keep the
		// site's copy, and write the drop-in from it.
		const installedVersion = await this.getPluginVersion( sqliteDestPath );
		const bundledVersion = await this.getPluginVersion( sqliteSourcePath );
		const keepInstalled =
			!! installedVersion && !! bundledVersion && semver.gt( installedVersion, bundledVersion );
		const dropinSourcePath = keepInstalled ? sqliteDestPath : sqliteSourcePath;

		await fs.promises.mkdir( databasePath, { recursive: true } );

		if ( await this.shouldReplaceDbDropin( sitePath ) ) {
			const dbCopyContent = await fs.promises.readFile(
				path.join( dropinSourcePath, 'db.copy' ),
				'utf8'
			);
			const updatedContent = dbCopyContent
				.replace(
					"'{SQLITE_IMPLEMENTATION_FOLDER_PATH}'",
					`realpath( __DIR__ . '/mu-plugins/${ sqliteDirname }' )`
				)
				.replace( /^<\?php\s*\n/, ( openingTag ) => `${ openingTag }${ DB_PATH_DEFINITION }` )
				.concat( DB_CONNECTION_CHECK );
			await fs.promises.writeFile( path.join( wpContentPath, 'db.php' ), updatedContent );
			// `wp sqlite import` and `export` run before db.php and would follow this file instead
			// of the pin. Playground exports include it.
			await fs.promises.rm( path.join( databasePath, 'db-path.php' ), { force: true } );
		}

		if ( ! keepInstalled ) {
			await fs.promises.rm( sqliteDestPath, { recursive: true, force: true } );
			await fs.promises.cp( sqliteSourcePath, sqliteDestPath, {
				recursive: true,
				verbatimSymlinks: true,
			} );
		}
	}

	// Plugin headers aren't always full semver (e.g. "3.2").
	private async getPluginVersion( pluginPath: string ): Promise< semver.SemVer | null > {
		return semver.coerce( await this.getSqliteVersionFromInstallation( pluginPath ), {
			includePrerelease: true,
		} );
	}

	async keepSqliteIntegrationUpdated( sitePath: string ): Promise< void > {
		if ( await needsSqliteSetup( sitePath ) ) {
			await this.installSqliteIntegration( sitePath );
		}
	}

	async isSqliteInstalled( sitePath: string ): Promise< boolean > {
		return (
			fs.existsSync( path.join( sitePath, 'wp-content', 'mu-plugins', this.getSqliteDirname() ) ) &&
			fs.existsSync( path.join( sitePath, 'wp-content', 'db.php' ) )
		);
	}
}
