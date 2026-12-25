import fs from 'fs';
import path from 'path';
import { createInterface } from 'readline';
import { generateBackupFilename } from '@studio/common/lib/generate-backup-filename';
import { ImportEvents } from '@studio/common/lib/import-export-events';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { writeStudioMuPlugins } from '@studio/common/lib/mu-plugins';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { serializePlugins } from '@studio/common/lib/serialize-plugins';
import {
	RecommendedPHPVersion,
	SupportedPHPVersions,
	type SupportedPHPVersion,
} from '@studio/common/types/php-versions';
import { __, sprintf } from '@wordpress/i18n';
import { move } from 'fs-extra';
import semver from 'semver';
import trash from 'trash';
import { ensureWpConfig } from 'cli/lib/native-php/site-setup';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { summarizeWpCliStderr } from 'cli/lib/wp-cli-stderr';
import { LoggerError } from 'cli/logger';
import { ImportExportEventEmitter } from '../../events';
import { BackupContents, MetaFileData } from '../types';
import { updateSiteUrl } from '../update-site-url';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export interface ImporterResult extends Omit< BackupContents, 'metaFile' > {
	meta?: MetaFileData;
}

export interface Importer extends ImportExportEventEmitter {
	import( site: ConfigSite ): Promise< ImporterResult >;
}

// Recovers from EEXIST/ENOTDIR by removing a non-directory blocker on the path.
export async function ensureDir( dir: string ): Promise< void > {
	try {
		await fs.promises.mkdir( dir, { recursive: true } );
	} catch ( error ) {
		if ( ! isErrnoException( error ) || ( error.code !== 'EEXIST' && error.code !== 'ENOTDIR' ) ) {
			throw error;
		}
		const parent = path.dirname( dir );
		if ( parent === dir ) {
			throw error;
		}
		await ensureDir( parent );
		try {
			const stat = await fs.promises.stat( dir );
			if ( ! stat.isDirectory() ) {
				await trash( dir );
				console.warn( `ensureDir: moved non-directory blocker at ${ dir } to trash` );
			}
		} catch ( e ) {
			if ( ! isErrnoException( e ) || e.code !== 'ENOENT' ) {
				throw e;
			}
		}
		await fs.promises.mkdir( dir, { recursive: true } );
	}
}

abstract class BaseImporter extends ImportExportEventEmitter implements Importer {
	protected meta?: MetaFileData;

	constructor( protected backup: BackupContents ) {
		super();
	}

	abstract import( site: ConfigSite ): Promise< ImporterResult >;

	// Get a supported PHP version string based on a specific input string, the
	// underlying meta.json file or the ConfigSite object.
	protected resolvePhpVersion( site: ConfigSite, rawVersion?: string ): SupportedPHPVersion {
		const version = semver.coerce( rawVersion ?? this.meta?.phpVersion ?? site.phpVersion );
		if ( ! version ) {
			return RecommendedPHPVersion;
		}

		const parsedVersion = `${ version.major }.${ version.minor }`;

		return SupportedPHPVersions.includes( parsedVersion as SupportedPHPVersion )
			? ( parsedVersion as SupportedPHPVersion )
			: RecommendedPHPVersion;
	}

	protected async importDatabase( site: ConfigSite, sqlFiles: string[] ): Promise< void > {
		if ( ! sqlFiles.length ) {
			return;
		}

		this.emit( ImportEvents.IMPORT_DATABASE_START );

		const sortedSqlFiles = sqlFiles.sort( ( a, b ) => a.localeCompare( b ) );
		const previousTables = await this.listTables( site );
		await this.importSqlFiles( site, sortedSqlFiles );
		await this.useImportedTablePrefix( site, previousTables );
		await updateSiteUrl( site );
		await this.upgradeDatabase( site );
		this.emit( ImportEvents.IMPORT_DATABASE_COMPLETE );
	}

	protected reportSqlFile( files: string[], index: number ) {
		this.emit( ImportEvents.IMPORT_DATABASE_PROGRESS, {
			currentFile: path.basename( files[ index ] ),
			processedFiles: index + 1,
			totalFiles: files.length,
		} );
	}

	protected async importSqlFiles( site: ConfigSite, files: string[] ) {
		for ( const [ index, sqlFile ] of files.entries() ) {
			const sqlTempFile = `${ generateBackupFilename( 'sql' ) }.sql`;
			const tmpPath = path.join( site.path, sqlTempFile );
			this.reportSqlFile( files, index );

			try {
				await move( sqlFile, tmpPath );
				await this.prepareSqlFile( tmpPath );

				await using command = await runWpCliCommand(
					site,
					[
						'sqlite',
						'import',
						sqlTempFile,
						'--enable-ast-driver',
						'--skip-plugins',
						'--skip-themes',
					],
					{
						requireSqliteCliCommand: true,
						phpVersion: this.resolvePhpVersion( site ),
					}
				);

				this.checkImport(
					sqlFile,
					await command.response.exitCode,
					await command.response.stderrText
				);
			} finally {
				await this.safelyDeletePath( tmpPath );
			}
		}
	}

	protected checkImport( sqlFile: string, exitCode: number, stderr: string ) {
		if ( stderr ) {
			console.error( sprintf( __( 'Error during import of %s:' ), sqlFile ), stderr );
		}
		if ( exitCode !== 0 ) {
			throw new LoggerError(
				sprintf(
					__( 'Database import failed: %s' ),
					summarizeWpCliStderr( stderr ) || path.basename( sqlFile )
				),
				undefined,
				'database_import'
			);
		}
	}

	// A database from an older WordPress would otherwise send wp-admin to its "Database Update
	// Required" screen. Left as is on failure: that screen still offers the upgrade.
	protected async upgradeDatabase( site: ConfigSite ): Promise< void > {
		await using command = await runWpCliCommand(
			site,
			[ 'core', 'update-db', '--skip-plugins', '--skip-themes' ],
			{ phpVersion: this.resolvePhpVersion( site ) }
		);
		const stderr = await command.response.stderrText;
		if ( ( await command.response.exitCode ) !== 0 ) {
			console.error( `Database upgrade failed: ${ summarizeWpCliStderr( stderr ) }` );
		}
	}

	private async listTables( site: ConfigSite ): Promise< string[] | undefined > {
		await using tables = await runWpCliCommand(
			site,
			[
				'sqlite',
				'tables',
				'--format=json',
				'--enable-ast-driver',
				'--skip-plugins',
				'--skip-themes',
			],
			{ requireSqliteCliCommand: true, phpVersion: this.resolvePhpVersion( site ) }
		);
		try {
			return parseJsonFromPhpOutput( await tables.response.stdoutText ) as string[];
		} catch {
			return undefined;
		}
	}

	// A database from another site may prefix its tables otherwise, so wp-config.php names the prefix
	// of the site the import added. A plugin's or subsite's tables can end in `options` too, but only
	// a site's own prefix also has `users`. An import that adds no site keeps the current prefix.
	private async useImportedTablePrefix(
		site: ConfigSite,
		previousTables: string[] | undefined
	): Promise< void > {
		const names = await this.listTables( site );
		if ( ! names ) {
			return;
		}
		const isNew = ( table: string ) =>
			!! previousTables && names.includes( table ) && ! previousTables.includes( table );
		const prefixes = names
			.filter( ( table ) => table.endsWith( 'options' ) && table !== 'options' )
			.map( ( table ) => table.slice( 0, -'options'.length ) )
			.sort( ( a, b ) => a.length - b.length );
		const config = await fs.promises.readFile( path.join( site.path, 'wp-config.php' ), 'utf8' );
		const current = /\$table_prefix\s*=\s*['"]([^'"]*)['"]/.exec( config )?.[ 1 ];
		const prefix =
			prefixes.find(
				( candidate ) => isNew( `${ candidate }options` ) && isNew( `${ candidate }users` )
			) ??
			prefixes.find( ( candidate ) => candidate === current ) ??
			prefixes[ 0 ];
		if ( prefix && prefix !== current ) {
			await using update = await runWpCliCommand(
				site,
				[ 'config', 'set', 'table_prefix', prefix, '--type=variable' ],
				{ requireSqliteCliCommand: true, phpVersion: this.resolvePhpVersion( site ) }
			);
			await update.response.exitCode;
		}
	}

	protected async prepareSqlFile( _tmpPath: string ): Promise< void > {
		// This method can be overridden by subclasses to prepare the SQL file before import.
	}

	protected async safelyDeletePath( path: string ): Promise< void > {
		try {
			await fs.promises.rm( path, { recursive: true, force: true } );
		} catch ( error ) {
			console.error( `Failed to safely delete path ${ path }:`, error );
		}
	}
}

abstract class BaseBackupImporter extends BaseImporter {
	protected shouldCleanUpBeforeImport: boolean = true;

	async import( site: ConfigSite ): Promise< ImporterResult > {
		try {
			if ( this.shouldCleanUpBeforeImport ) {
				await this.moveExistingWpContentToTrash( site.path );
			}
			if ( this.backup.metaFile ) {
				this.meta = await this.parseMetaFile( site );
			}
			await this.importWpConfig( site );
			await this.importWpContent( site );
			if ( this.backup.sqlFiles.length ) {
				const databaseDir = path.join( site.path, 'wp-content', 'database' );
				const dbPath = path.join( databaseDir, '.ht.sqlite' );

				await this.moveExistingDatabaseToTrash( dbPath );
				await this.createEmptyDatabase( dbPath );
				await this.importDatabase( site, this.backup.sqlFiles );
			}

			return {
				extractionDirectory: this.backup.extractionDirectory,
				sqlFiles: this.backup.sqlFiles,
				wpContentFiles: this.backup.wpContentFiles,
				wpContentDirectory: this.backup.wpContentDirectory,
				wpConfig: this.backup.wpConfig,
				meta: this.meta,
			};
		} catch ( error ) {
			this.emit(
				ImportEvents.IMPORT_ERROR,
				error instanceof Error ? error.message : String( error )
			);
			throw error;
		}
	}

	protected abstract parseMetaFile( site: ConfigSite ): Promise< MetaFileData | undefined >;

	protected async createEmptyDatabase( dbPath: string ): Promise< void > {
		await fs.promises.writeFile( dbPath, '' );
	}

	protected async moveExistingDatabaseToTrash( dbPath: string ): Promise< void > {
		if ( ! fs.existsSync( dbPath ) ) {
			return;
		}
		await trash( dbPath );
	}

	protected async moveExistingWpContentToTrash( rootPath: string ): Promise< void > {
		const wpContentDir = path.join( rootPath, 'wp-content' );
		try {
			if ( ! fs.existsSync( wpContentDir ) ) {
				return;
			}
			const contentToKeep = [
				/^mu-plugins$/, // Match mu-plugins directory exactly
				/^mu-plugins(\/|\\)sqlite-database-integration(\/|\\)?.*/, // Match sqlite-database-integration dir and contents
				/^database(\/|\\)?.*/, // Match database dir and all contents
				/^db\.php$/, // Exact match for db.php
				/^index\.php$/, // Exact match for index.php
				/^languages(\/|\\)?.*/, // Match languages dir and all contents
			];

			const contents = await fs.promises.readdir( wpContentDir, { recursive: true } );

			for ( const content of contents ) {
				if ( contentToKeep.some( ( pattern ) => pattern.test( content ) ) ) {
					continue;
				}
				await this.safelyDeletePath( path.join( wpContentDir, content ) );
			}
		} catch {
			return;
		}
	}

	protected async importWpConfig( site: ConfigSite ): Promise< void > {
		const wpConfigPath = path.join( site.path, 'wp-config.php' );
		const wpConfigSamplePath = path.join( site.path, 'wp-config-sample.php' );

		if ( this.backup.wpConfig ) {
			await fs.promises.copyFile( this.backup.wpConfig, wpConfigPath );
		} else if ( ! fs.existsSync( wpConfigPath ) && fs.existsSync( wpConfigSamplePath ) ) {
			await fs.promises.copyFile( wpConfigSamplePath, wpConfigPath );
		}

		await ensureWpConfig( site.path, this.resolvePhpVersion( site ), undefined, {
			forceDefaultDatabaseName: true,
		} );
	}

	protected async importWpContent( site: ConfigSite ): Promise< void > {
		this.emit( ImportEvents.IMPORT_WP_CONTENT_START );
		const extractionDirectory = this.backup.extractionDirectory;
		const wpContentSourceDir = this.backup.wpContentDirectory;
		const wpContentDestDir = path.join( site.path, 'wp-content' );

		const filesByType = this.categorizeWpContentFiles( this.backup.wpContentFiles );
		let processedItems = 0;
		const totalItems = this.backup.wpContentFiles.length;

		for ( const [ type, files ] of Object.entries( filesByType ) ) {
			for ( const file of files ) {
				try {
					const stats = await fs.promises.lstat( file );
					if ( stats.isDirectory() ) {
						continue;
					}
				} catch {
					/**
					 * If the file does not exist, skip it.
					 * This can happen if a empty directory is included in the backup
					 * because the empty directory won't be included in the extraction.
					 */
					continue;
				}

				const relativePath = path.relative(
					path.join( extractionDirectory, wpContentSourceDir ),
					file
				);

				const destPath = path.join( wpContentDestDir, relativePath );
				await ensureDir( path.dirname( destPath ) );
				await fs.promises.copyFile( file, destPath );

				processedItems++;

				this.emit( ImportEvents.IMPORT_WP_CONTENT_PROGRESS, {
					type: type as 'plugins' | 'themes' | 'uploads' | 'other',
					currentItem: relativePath,
					processedItems,
					totalItems,
				} );
			}
		}

		await keepSqliteIntegrationUpdated( site.path );
		await writeStudioMuPlugins( site.path, site.isWpAutoUpdating, site.id );

		this.emit( ImportEvents.IMPORT_WP_CONTENT_COMPLETE );
	}

	protected categorizeWpContentFiles( files: string[] ): Record< string, string[] > {
		const categorized: Record< string, string[] > = {
			plugins: [],
			themes: [],
			uploads: [],
			other: [],
		};

		for ( const file of files ) {
			const segments = file.split( /[/\\]/ );

			if ( segments.includes( 'plugins' ) ) {
				categorized.plugins.push( file );
			} else if ( segments.includes( 'themes' ) ) {
				categorized.themes.push( file );
			} else if ( segments.includes( 'uploads' ) ) {
				categorized.uploads.push( file );
			} else {
				categorized.other.push( file );
			}
		}

		return categorized;
	}
}

// Keep sqlite import's bootstrap phase and a separate driver and parser for each file.
const importTables = `WP_CLI::add_command( 'studio-import-tables', static function () {
	$dir = getenv( 'STUDIO_IMPORT_DIR' );
	$count = (int) getenv( 'STUDIO_IMPORT_COUNT' );
	for ( $i = 0; $i < $count; ++$i ) {
		fwrite( STDOUT, PHP_EOL . "studio-import:$i" . PHP_EOL );
		WP_CLI::run_command(
			[ 'sqlite', 'import', "$dir/$i.sql" ],
			[ 'enable-ast-driver' => true ]
		);
		// Release any driver cycles still holding a transaction before the next file.
		gc_collect_cycles();
	}
	fwrite( STDOUT, PHP_EOL . 'studio-import:done' . PHP_EOL );
}, [ 'when' => 'after_wp_config_load' ] );`;

export class JetpackImporter extends BaseBackupImporter {
	// Jetpack importer follows merge strategy to support selective sync
	protected shouldCleanUpBeforeImport = false;

	protected async importSqlFiles( site: ConfigSite, files: string[] ) {
		if ( files.length < 2 ) {
			return super.importSqlFiles( site, files );
		}

		// Use the private extraction directory and keep archive names out of PHP and argv.
		const root = await fs.promises.realpath( this.backup.extractionDirectory );
		const dir = await fs.promises.mkdtemp( path.join( root, 'sql-' ) );
		try {
			for ( const [ index, file ] of files.entries() ) {
				const source = await fs.promises.realpath( file );
				if (
					! source.startsWith( root + path.sep ) ||
					! ( await fs.promises.lstat( file ) ).isFile()
				) {
					throw new LoggerError(
						sprintf( __( 'Database import failed: %s' ), path.basename( file ) ),
						undefined,
						'database_import'
					);
				}
				await fs.promises.rename( source, path.join( dir, `${ index }.sql` ) );
			}
			await using command = await runWpCliCommand(
				site,
				[
					'studio-import-tables',
					`--exec=${ importTables }`,
					'--skip-plugins',
					'--skip-themes',
					'--quiet',
				],
				{
					requireSqliteCliCommand: true,
					phpVersion: this.resolvePhpVersion( site ),
					env: { STUDIO_IMPORT_DIR: dir, STUDIO_IMPORT_COUNT: String( files.length ) },
					streamStdout: true,
				}
			);
			let next = 0;
			let complete = false;
			for await ( const line of createInterface( { input: command.response.stdout } ) ) {
				if ( next < files.length && line === `studio-import:${ next }` ) {
					this.reportSqlFile( files, next );
					next++;
				} else if ( next === files.length && line === 'studio-import:done' ) {
					complete = true;
				}
			}
			const exitCode = await command.response.exitCode;
			this.checkImport(
				files[ Math.max( 0, next - 1 ) ],
				complete ? exitCode : 1,
				await command.response.stderrText
			);
		} finally {
			await this.safelyDeletePath( dir );
		}
	}

	protected async parseMetaFile( site: ConfigSite ): Promise< MetaFileData | undefined > {
		const metaFilePath = this.backup.metaFile;
		if ( ! metaFilePath ) {
			return;
		}
		this.emit( ImportEvents.IMPORT_META_START );
		try {
			const metaContent = await fs.promises.readFile( metaFilePath, 'utf-8' );
			const meta = JSON.parse( metaContent );
			return {
				phpVersion: this.resolvePhpVersion( site, meta?.phpVersion ),
				wordpressVersion: meta?.wordpressVersion || '',
			};
		} catch ( e ) {
			return;
		} finally {
			this.emit( ImportEvents.IMPORT_META_COMPLETE );
		}
	}

	async import( site: ConfigSite ): Promise< ImporterResult > {
		this.emit( ImportEvents.IMPORT_START, 'jetpack' );
		const result = await super.import( site );
		this.emit( ImportEvents.IMPORT_COMPLETE, 'jetpack' );
		return result;
	}
}

export class LocalImporter extends BaseBackupImporter {
	protected async parseMetaFile( site: ConfigSite ): Promise< MetaFileData | undefined > {
		const metaFilePath = this.backup.metaFile;
		if ( ! metaFilePath ) {
			return;
		}
		this.emit( ImportEvents.IMPORT_META_START );
		try {
			const metaContent = await fs.promises.readFile( metaFilePath, 'utf-8' );
			const meta = JSON.parse( metaContent );
			return {
				phpVersion: this.resolvePhpVersion( site, meta?.services?.php?.version ),
				wordpressVersion: '',
			};
		} catch ( e ) {
			return;
		} finally {
			this.emit( ImportEvents.IMPORT_META_COMPLETE );
		}
	}

	async import( site: ConfigSite ): Promise< ImporterResult > {
		this.emit( ImportEvents.IMPORT_START, 'local' );
		const result = await super.import( site );
		this.emit( ImportEvents.IMPORT_COMPLETE, 'local' );
		return result;
	}
}

export class PlaygroundImporter extends BaseBackupImporter {
	protected async importDatabase( site: ConfigSite, sqlFiles: string[] ): Promise< void > {
		if ( ! sqlFiles.length ) {
			return;
		}

		this.emit( ImportEvents.IMPORT_DATABASE_START );

		for ( const sqlFile of sqlFiles ) {
			await move( sqlFile, path.join( site.path, 'wp-content', 'database', '.ht.sqlite' ), {
				overwrite: true,
			} );
		}
		await updateSiteUrl( site );
		await this.upgradeDatabase( site );

		this.emit( ImportEvents.IMPORT_DATABASE_COMPLETE );
	}

	protected async parseMetaFile(): Promise< MetaFileData | undefined > {
		return undefined;
	}

	async import( site: ConfigSite ): Promise< ImporterResult > {
		this.emit( ImportEvents.IMPORT_START, 'playground' );
		const result = await super.import( site );
		this.emit( ImportEvents.IMPORT_COMPLETE, 'playground' );
		return result;
	}
}

export class SQLImporter extends BaseImporter {
	async import( site: ConfigSite ): Promise< ImporterResult > {
		this.emit( ImportEvents.IMPORT_START, 'sql' );

		try {
			await keepSqliteIntegrationUpdated( site.path );
			await this.importDatabase( site, this.backup.sqlFiles );

			this.emit( ImportEvents.IMPORT_COMPLETE, 'sql' );
			return {
				extractionDirectory: this.backup.extractionDirectory,
				sqlFiles: this.backup.sqlFiles,
				wpConfig: this.backup.wpConfig,
				wpContentFiles: this.backup.wpContentFiles,
				wpContentDirectory: this.backup.wpContentDirectory,
			};
		} catch ( error ) {
			this.emit(
				ImportEvents.IMPORT_ERROR,
				error instanceof Error ? error.message : String( error )
			);
			throw error;
		}
	}
}

export class WpressImporter extends BaseBackupImporter {
	protected async parseMetaFile(): Promise< MetaFileData > {
		const packageJsonPath = path.join( this.backup.extractionDirectory, 'package.json' );
		try {
			const packageContent = await fs.promises.readFile( packageJsonPath, 'utf8' );
			const {
				Template: template = '',
				Stylesheet: stylesheet = '',
				Plugins: plugins = [],
			} = JSON.parse( packageContent );
			return { template, stylesheet, plugins };
		} catch ( error ) {
			console.error( 'Error reading package.json:', error );
			return { template: '', stylesheet: '', plugins: [] };
		}
	}

	protected async prepareSqlFile( tmpPath: string ): Promise< void > {
		const tempOutputPath = `${ tmpPath }.tmp`;
		const readStream = fs.createReadStream( tmpPath, 'utf8' );
		const writeStream = fs.createWriteStream( tempOutputPath, 'utf8' );

		const rl = createInterface( {
			input: readStream,
			crlfDelay: Infinity,
		} );

		rl.on( 'line', ( line: string ) => {
			writeStream.write( line.replace( /SERVMASK_PREFIX/g, 'wp' ) + '\n' );
		} );

		await new Promise( ( resolve, reject ) => {
			rl.on( 'close', resolve );
			rl.on( 'error', reject );
		} );

		await new Promise( ( resolve, reject ) => {
			writeStream.end( resolve );
			writeStream.on( 'error', reject );
		} );

		await fs.promises.rename( tempOutputPath, tmpPath );
	}

	protected async addSqlToSetTheme( sqlFiles: string[] ): Promise< void > {
		const { template, stylesheet } = this.meta || {};
		if ( ! template || ! stylesheet ) {
			return;
		}

		const themeUpdateSql = `
				UPDATE wp_options SET option_value = '${ template }' WHERE option_name = 'template';
				UPDATE wp_options SET option_value = '${ stylesheet }' WHERE option_name = 'stylesheet';
			`;
		const sqliteSetThemePath = path.join(
			this.backup.extractionDirectory,
			'studio-wpress-theme.sql'
		);
		await fs.promises.writeFile( sqliteSetThemePath, themeUpdateSql );
		sqlFiles.push( sqliteSetThemePath );
	}

	protected async addSqlToActivatePlugins( sqlFiles: string[] ): Promise< void > {
		const { plugins = [] } = this.meta || {};
		if ( plugins.length === 0 ) {
			return;
		}

		const serializedPlugins = serializePlugins( plugins );
		const activatePluginsSql = `
			INSERT INTO wp_options (option_name, option_value, autoload) VALUES ('active_plugins', '${ serializedPlugins }', 'yes')
			ON DUPLICATE KEY UPDATE option_value = VALUES(option_value), autoload = VALUES(autoload);
		`;

		const sqliteActivatePluginsPath = path.join(
			this.backup.extractionDirectory,
			'studio-wpress-activate-plugins.sql'
		);
		await fs.promises.writeFile( sqliteActivatePluginsPath, activatePluginsSql );
		sqlFiles.push( sqliteActivatePluginsPath );
	}

	protected async importDatabase( site: ConfigSite, sqlFiles: string[] ): Promise< void > {
		await this.addSqlToSetTheme( sqlFiles );
		await this.addSqlToActivatePlugins( sqlFiles );
		await super.importDatabase( site, sqlFiles );
	}

	async import( site: ConfigSite ): Promise< ImporterResult > {
		this.emit( ImportEvents.IMPORT_START, 'wpress' );
		const result = await super.import( site );
		this.emit( ImportEvents.IMPORT_COMPLETE, 'wpress' );
		return result;
	}
}
